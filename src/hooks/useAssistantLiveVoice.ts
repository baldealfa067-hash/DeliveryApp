import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export function useAssistantLiveVoice(businessId:string,locale:string) {
 const [status,setStatus]=useState<"idle"|"connecting"|"live"|"error">("idle");
 const current=useRef<{pc?:RTCPeerConnection;stream?:MediaStream;audio?:HTMLAudioElement;timer?:number}|null>(null);
 const clean=useCallback(()=>{
  const s=current.current;current.current=null;if(!s)return;
  if(s.timer)window.clearTimeout(s.timer);
  if(s.pc){s.pc.onconnectionstatechange=null;s.pc.close()}
  s.stream?.getTracks().forEach(track=>track.stop());
  if(s.audio){s.audio.pause();s.audio.srcObject=null}
 },[]);
 const stop=useCallback(()=>{clean();setStatus("idle")},[clean]);
 useEffect(()=>{ setStatus("idle");return clean; },[clean,businessId,locale]);
 const start=async()=>{
  if(current.current)return;
  const s:NonNullable<typeof current.current>={};current.current=s;setStatus("connecting");
  const active=()=>current.current===s;
  const fail=()=>{if(active()){clean();setStatus("error")}};
  s.timer=window.setTimeout(fail,25000);
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
   if(!active()){stream.getTracks().forEach(track=>track.stop());return}
   s.stream=stream;
   const pc=new RTCPeerConnection();s.pc=pc;
   const audio=new Audio();audio.autoplay=true;s.audio=audio;
   pc.ontrack=(ev)=>{if(active()){audio.srcObject=ev.streams[0]??new MediaStream([ev.track]);void audio.play().catch(fail)}};
   pc.onconnectionstatechange=()=>{
    if(!active())return;
    if(pc.connectionState==="connected"){
     window.clearTimeout(s.timer);s.timer=window.setTimeout(stop,120000);setStatus("live");
    }else if(["failed","disconnected","closed"].includes(pc.connectionState)) fail();
   };
   stream.getAudioTracks().forEach(track=>pc.addTrack(track,stream));
   pc.createDataChannel("oai-events");
   const offer=await pc.createOffer();
   if(!active())return;
   await pc.setLocalDescription(offer);
   const {data,error}=await supabase.functions.invoke<{sdp:string}>("itudoo-ai-ledger",{
     body:{action:"realtime",businessId,locale,sdp:pc.localDescription?.sdp},
   });
   if(!active())return;
   if(error||!data?.sdp)throw new Error("session");
   await pc.setRemoteDescription({type:"answer",sdp:data.sdp});
  }catch{fail()}
 };
 return {status,start,stop};
}
