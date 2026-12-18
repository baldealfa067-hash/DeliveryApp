import { voiceToolDay } from "../../supabase/functions/_shared/itudoo-ai-voice-dates";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

type VoiceIssue="microphone"|"network"|"provider"|"no_reply"|"limit"|"startup"|"response_length";
type VoicePhase="listening"|"hearing"|"thinking"|"speaking";
export type VoicePdfArgs={from:string|null;to:string|null;language:"pt"|"fr"|"en"};
type LiveSession={pc?:RTCPeerConnection;channel?:RTCDataChannel;stream?:MediaStream;audio?:HTMLAudioElement;timer?:number;drainTimer?:number;grace?:number;replyTimer?:number;connected?:boolean;interrupt?:()=>void;interruptTimer?:number;playbackTimer?:number;completionTimer?:number;seen:Set<string>};
export function useAssistantLiveVoice(businessId:string,locale:string,onPdf?:(args:VoicePdfArgs)=>Promise<boolean>,onStockForm?:(lines:unknown)=>boolean,onReport?:()=>void) {
 const [status,setStatus]=useState<"idle"|"connecting"|"live"|"error"|"ended">("idle");
 const [phase,setPhase]=useState<VoicePhase>("listening");
 const [soundBlocked,setSoundBlocked]=useState(false);
 const [issue,setIssue]=useState<VoiceIssue|null>(null);
 const report=useRef(onReport);report.current=onReport;
 const pdf=useRef(onPdf);pdf.current=onPdf;
 const stockForm=useRef(onStockForm);stockForm.current=onStockForm;
 const current=useRef<LiveSession|null>(null);
 const clean=useCallback(()=>{
  const s=current.current;current.current=null;if(!s)return;
  [s.timer,s.drainTimer,s.grace,s.replyTimer,s.interruptTimer,s.playbackTimer,s.completionTimer].forEach(t=>{if(t!==undefined)window.clearTimeout(t)});
  if(s.channel){s.channel.onmessage=null;s.channel.close();}
  if(s.pc){s.pc.onconnectionstatechange=null;s.pc.ontrack=null;s.pc.close()}
  s.stream?.getTracks().forEach(track=>track.stop());
  if(s.audio){s.audio.pause();s.audio.srcObject=null}
 },[]);
 const stop=useCallback(()=>{clean();setStatus("idle");setIssue(null);setSoundBlocked(false)},[clean]);
 useEffect(()=>{setStatus("idle");setIssue(null);setSoundBlocked(false);return clean;},[clean,businessId]);
 const enableSound=async()=>{const audio=current.current?.audio;if(!audio)return;
   try{await audio.play();setSoundBlocked(false)}catch{setSoundBlocked(true)}};
 const start=async()=>{
  if(current.current)return;
  if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection){setIssue("microphone");setStatus("error");return}
  const s:LiveSession={seen:new Set()};current.current=s;setStatus("connecting");setPhase("listening");setIssue(null);setSoundBlocked(false);
  const active=()=>current.current===s;
  const fail=(reason:VoiceIssue)=>{if(active()){clean();setIssue(reason);setStatus("error")}};
  const clearReply=()=>{if(s.replyTimer!==undefined)window.clearTimeout(s.replyTimer);s.replyTimer=undefined;};
  s.timer=window.setTimeout(()=>fail("network"),25000);
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(!active()){stream.getTracks().forEach(track=>track.stop());return}
   s.stream=stream;
   const pc=new RTCPeerConnection();s.pc=pc;
   const audio=new Audio();audio.autoplay=true;s.audio=audio;
   pc.ontrack=(ev)=>{if(active()){audio.srcObject=ev.streams[0]??new MediaStream([ev.track]);void enableSound()}};
   pc.onconnectionstatechange=()=>{
    if(!active())return;
    if(pc.connectionState==="connected"){
     if(s.grace!==undefined)window.clearTimeout(s.grace);
     if(!s.connected){s.connected=true;window.clearTimeout(s.timer);s.timer=window.setTimeout(endAfterTurn,120000);}
     setStatus("live");
    }else if(pc.connectionState==="disconnected"){
     if(s.grace!==undefined)window.clearTimeout(s.grace);
     s.grace=window.setTimeout(()=>fail("network"),10000);
    }else if(pc.connectionState==="failed"||pc.connectionState==="closed")fail("network");
   };
   const microphoneTracks=stream.getAudioTracks();
   const enableMicrophone=(enabled:boolean)=>microphoneTracks.forEach(track=>{track.enabled=enabled;});
   microphoneTracks.forEach(track=>pc.addTrack(track,stream));
   const channel=pc.createDataChannel("oai-events");s.channel=channel;
   let working=false, queuedResult=false, playing=false, pendingTools=0, pdfCalls=0;
   let playbackId:string|undefined, generatingId:string|undefined, lastDoneId:string|undefined, interruptErrorId:string|undefined;
   let ending=false, hearing=false, awaitingResponse=false;
   const end=()=>{if(active()){clean();setStatus("ended");}};
   const busy=()=>hearing||awaitingResponse||working||playing||pendingTools>0||queuedResult;
   // Stop accepting new turns at two minutes. The audio stream can outlive
   // response.done, including when a tool has to request a second response.
   const finishIfQuiet=()=>{
    if(!ending||!active())return;
    window.clearTimeout(s.drainTimer);
    if(!busy())s.drainTimer=window.setTimeout(()=>{if(!busy())end()},500);
   };
   const endAfterTurn=()=>{
    if(!active())return;
    ending=true;
    if(!hearing)enableMicrophone(false);
    // Bound a stalled connection if a WebRTC completion event never arrives.
    s.timer=window.setTimeout(end,120000);
    finishIfQuiet();
   };
   const resetPlaybackTimer=()=>{window.clearTimeout(s.playbackTimer);s.playbackTimer=undefined;};
   const resetCompletionTimer=()=>{window.clearTimeout(s.completionTimer);s.completionTimer=undefined;};
   const settlePhase=()=>{
    if(playing||hearing)return;
    const ready=!awaitingResponse&&!working&&pendingTools===0&&!queuedResult;
    enableMicrophone(ready&&!ending);
    setPhase(ready?"listening":"thinking");
   };
   const clearPlayback=()=>{
    if(!active()||!playing||s.interruptTimer!==undefined)return;
    if(channel.readyState!=="open"){fail("network");return;}
    try{
     channel.send(JSON.stringify({type:"output_audio_buffer.clear"}));
     s.interruptTimer=window.setTimeout(()=>fail("network"),5000);
    }catch{fail("network")}
   };
   s.interrupt=()=>{
    if(!active()||!playing||s.interruptTimer!==undefined||channel.readyState!=="open")return;
    if(working&&(!playbackId||playbackId===generatingId)){
     interruptErrorId=crypto.randomUUID();
     channel.send(JSON.stringify({type:"response.cancel",event_id:interruptErrorId,...(generatingId?{response_id:generatingId}:{})}));
    }
    clearPlayback();
   };
   const answerTool=()=>{if(active()&&!working&&!pendingTools&&queuedResult&&channel.readyState==="open"){
      queuedResult=false;awaitingResponse=true;channel.send(JSON.stringify({type:"response.create"}));
   }};
   channel.onmessage=async(ev)=>{
    if(!active()||typeof ev.data!=="string")return;
    let message;try{message=JSON.parse(ev.data)}catch{return}
    if(!message||typeof message.type!=="string")return;
    switch(message.type){
     case "input_audio_buffer.speech_started": if(playing||ending)break;hearing=true;clearReply();setIssue(null);setPhase("hearing");break;
     case "input_audio_buffer.speech_stopped":
      if(playing||ending&&!hearing)break;
      hearing=false;awaitingResponse=true;if(ending)enableMicrophone(false);
      clearReply();setPhase("thinking");s.replyTimer=window.setTimeout(()=>{if(active())setIssue("no_reply")},18000);break;
     case "response.created":resetCompletionTimer();hearing=false;awaitingResponse=false;working=true;generatingId=message.response?.id;setIssue(null);if(!playing)setPhase("thinking");break;
     case "output_audio_buffer.started":
      // Use the WebRTC playback events, not generation events: audio can still be playing after response.done.
      resetPlaybackTimer();resetCompletionTimer();
      hearing=false;awaitingResponse=false;playing=true;playbackId=typeof message.response_id==="string"?message.response_id:undefined;
      enableMicrophone(false);clearReply();setIssue(null);setPhase("speaking");break;
     case "output_audio_buffer.stopped":case "output_audio_buffer.cleared":
      if(!playing||(playbackId&&message.response_id&&playbackId!==message.response_id))break;
      window.clearTimeout(s.interruptTimer);s.interruptTimer=undefined;
      resetPlaybackTimer();resetCompletionTimer();
      playing=false;playbackId=undefined;settlePhase();
      if(working)s.completionTimer=window.setTimeout(()=>{if(active()&&working&&!playing)fail("network")},12000);
      break;
     case "response.done":{
      const id=typeof message.response?.id==="string"?message.response.id:undefined;
      if(id&&(id===lastDoneId||generatingId&&id!==generatingId))break;
      if(id)lastDoneId=id;
      resetCompletionTimer();
      working=false;awaitingResponse=false;generatingId=undefined;answerTool();clearReply();
      if(message.response?.status==="failed"||message.response?.status==="incomplete")
       setIssue(message.response?.status_details?.reason==="max_output_tokens"?"response_length":"provider");
      if(!playing)settlePhase();
      else if(s.playbackTimer===undefined){
       // Generation can finish with audio still queued. Never unmute from
       // response.done alone. If drain never arrives, request a buffer clear
       // and only reopen the mic on its acknowledgment.
       s.playbackTimer=window.setTimeout(clearPlayback,30000);
      }
      break;
     }
     case "response.function_call_arguments.done":{
      const id=message.call_id;
      if(!["sales_pdf","restaurant_report","prepare_stock_form"].includes(message.name)||typeof id!=="string"||s.seen.has(id)||s.seen.size>=32)break;
      s.seen.add(id);
      pendingTools++;
      let output:unknown=message.name==="sales_pdf"?{created:false}:message.name==="prepare_stock_form"?{prepared:false}:{ok:false,error:"report_unavailable"};
      try{
       const args=JSON.parse(message.arguments);
       const from=voiceToolDay(args.from),to=voiceToolDay(args.to);
       if(message.name==="sales_pdf"){
        if(pdfCalls<3&&(from===null&&to===null||typeof from==="string"&&typeof to==="string")&&["pt","fr","en"].includes(args.language)){
         pdfCalls++;
         output={created:await pdf.current?.({...args,from,to})??false};
        }
       }else if(message.name==="prepare_stock_form"){
        output={prepared:stockForm.current?.(args.lines)??false};
       }else if(typeof args.topic==="string"&&from!==undefined&&to!==undefined&&(args.name===null||typeof args.name==="string"&&args.name.length<=120)){
        report.current?.();
        const {data,error}=await supabase.functions.invoke("itudoo-ai-ledger",{body:{action:"voice_report",businessId,topic:args.topic,from,to,name:args.name}});
        if(!error&&data?.ok===true)output=data;
        else {
         const context=(error as {context?:Response}|null)?.context;
         if(context?.status===400){
          const body=await context.json().catch(()=>null);
          if(["period","name","topic"].includes(body?.error))output={ok:false,error:body.error};
         }
        }
       }
      }catch{/* Never claim an unsuccessful tool worked. */}
      pendingTools--;
      if(active()&&channel.readyState==="open"){
        channel.send(JSON.stringify({type:"conversation.item.create",item:{type:"function_call_output",call_id:id,output:JSON.stringify(output)}}));
        queuedResult=true;answerTool();settlePhase();
      }
      break;
     }
     case "error":if(interruptErrorId&&message.error?.event_id===interruptErrorId&&message.error?.code==="response_cancel_not_active")break;clearReply();setIssue("provider");if(!playing)setPhase("listening");break;
    }
    finishIfQuiet();
   };
   const offer=await pc.createOffer();
   if(!active())return;
   await pc.setLocalDescription(offer);
   const {data,error}=await supabase.functions.invoke<{sdp:string}>("itudoo-ai-ledger",{
     body:{action:"realtime",businessId,locale,reportTools:true,stockForm:!!stockForm.current,sdp:pc.localDescription?.sdp},
   });
   if(!active())return;
   if(error){
    const context=(error as {context?:Response}).context;
    if(context?.status===429){
     const result=await context.json().catch(()=>null);
     fail(result?.error==="limit"?"limit":"startup");
    }else fail("startup");
    return;
   }
   if(!data?.sdp){fail("startup");return}
   await pc.setRemoteDescription({type:"answer",sdp:data.sdp});
  }catch(error){fail(error instanceof DOMException&&["NotAllowedError","NotFoundError","NotReadableError","SecurityError"].includes(error.name)?"microphone":"network")}
 };
 return {status,phase,issue,soundBlocked,start,stop,enableSound,interrupt:()=>current.current?.interrupt?.()};
}
