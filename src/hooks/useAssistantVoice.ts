import { useEffect, useRef, useState } from "react";

export const AUDIO_MAX_BYTES=4_000_000;
export const AUDIO_MAX_TIME=60_000;
export function useAssistantVoice() {
  const stream=useRef<MediaStream|null>(null), recorder=useRef<MediaRecorder|null>(null);
  const timeout=useRef<ReturnType<typeof setTimeout>|undefined>(undefined), alive=useRef(true), generation=useRef(0);
  const [status,setStatus]=useState<"idle"|"requesting"|"recording">("idle");
  const [clip,setClip]=useState<Blob|null>(null);
  const [problem,setProblem]=useState<"audioUnavailable"|"audioError"|"audioLimit"|null>(null);
  const stopTracks=()=>{stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;clearTimeout(timeout.current);};
  const reset=()=>{
    generation.current++;
    if(recorder.current && recorder.current.state!=="inactive")recorder.current.stop();
    stopTracks();setStatus("idle");setClip(null);setProblem(null);
  };
  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;generation.current++;if(recorder.current?.state==="recording")recorder.current.stop();stopTracks()};
  },[]);
  async function start(){
    if(status!=="idle")return;
    if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder==="undefined"){setProblem("audioUnavailable");return}
    const id=++generation.current;
    setClip(null);setProblem(null);setStatus("requesting");
    try{
      const input=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!alive.current || generation.current!==id){input.getTracks().forEach(t=>t.stop());return}
      stream.current=input;
      const type=["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus"].find(m=>MediaRecorder.isTypeSupported(m));
      const mr=new MediaRecorder(input,type?{mimeType:type,audioBitsPerSecond:32000}:undefined);
      recorder.current=mr;
      const chunks:Blob[]=[];
      let size=0;
      mr.ondataavailable=(e)=>{if(e.data.size){chunks.push(e.data);size+=e.data.size;if(size>AUDIO_MAX_BYTES&&mr.state==="recording")mr.stop()}};
      mr.onerror=()=>{if(generation.current===id){stopTracks();setStatus("idle");setProblem("audioError")}};
      mr.onstop=()=>{
        if(!alive.current || generation.current!==id)return;
        stopTracks();setStatus("idle");
        if(size>AUDIO_MAX_BYTES){setProblem("audioLimit");return}
        if(size) setClip(new Blob(chunks,{type:mr.mimeType||chunks[0].type}));
        else setProblem("audioError");
      };
      mr.start(300);setStatus("recording");
      timeout.current=setTimeout(()=>{if(mr.state==="recording")mr.stop()},AUDIO_MAX_TIME);
    }catch{
      if(alive.current && generation.current===id){stopTracks();setStatus("idle");setProblem("audioError")}
    }
  }
  const stop=()=>{if(recorder.current?.state==="recording")recorder.current.stop()};
  return {status,clip,problem,start,stop,reset};
}
