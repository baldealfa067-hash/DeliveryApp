import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { aiThreadReply, clearAiThreadSession, readAiThreadSession, safeThreadTurn, saveAiThreadTurn, type AiTextTurn } from "@/lib/itudoo-ai-thread-session";

type Remote={key:string;generation:string|null;loading:boolean;unavailable:boolean};
type Operation="load"|"append"|"reset";
const rpc=supabase.rpc.bind(supabase) as unknown as (name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:unknown}>;
async function threadRpc(businessId:string,operation:Operation,extra:Record<string,unknown>={}){
 const {data,error}=await rpc("itudoo_ai_text_thread",{p_business_id:businessId,p_operation:operation,...extra});
 if(error)throw new Error("text_thread");
 const result=aiThreadReply(data);
 if(!result)throw new Error("text_thread");
 return result;
}
export function useRestaurantAiTextThread(businessId:string,key:string|null,refresh:(turns:AiTextTurn[],version:string|null)=>void){
 const current=useRef<Remote|null>(null);
 const revision=useRef(0);
 const refreshRef=useRef(refresh);refreshRef.current=refresh;
 const [loadedKey,setLoadedKey]=useState<string|null>(null);
 const [unavailable,setUnavailable]=useState(false);
 useEffect(()=>{
  const epoch=++revision.current;
  current.current=key?{key,generation:null,loading:true,unavailable:false}:null;
  setUnavailable(false);setLoadedKey(null);
  if(!key)return;
  void(async()=>{
   try{
    const remote=await threadRpc(businessId,"load");
    if(revision.current!==epoch||current.current?.key!==key)return;
    if(remote.status!=="ok"||!remote.generation||!remote.turns)throw new Error("text_thread");
    current.current={key,generation:remote.generation,loading:false,unavailable:false};
    clearAiThreadSession(key);
    refreshRef.current(remote.turns,remote.generation);
   }catch{
    if(revision.current!==epoch||current.current?.key!==key)return;
    current.current={key,generation:null,loading:false,unavailable:true};
    refreshRef.current(readAiThreadSession(key),null);
    setUnavailable(true);
   }finally{if(revision.current===epoch)setLoadedKey(key);}
  })();
  return ()=>{revision.current++;current.current=null;};
 },[businessId,key]);
 const append=async(value:AiTextTurn,requestId:string)=>{
  const safe=safeThreadTurn(value), scope=current.current;
  if(!key||!safe||scope?.key!==key||scope.loading)return;
  const epoch=revision.current;
  if(!scope.generation){saveAiThreadTurn(key,safe);return;}
  try{
   const sent=await threadRpc(businessId,"append",{p_generation:scope.generation,p_request_id:requestId,p_turn:safe});
   if(revision.current!==epoch)return;
   if(sent.status==="stale"){
    // Another device reset or the thread expired. Never append this old reply
    // to the new generation. Rehydrate the authoritative new conversation.
    const latest=await threadRpc(businessId,"load");
    if(revision.current!==epoch)return;
    if(latest.status!=="ok"||!latest.generation||!latest.turns)throw new Error("text_thread");
    current.current={...scope,generation:latest.generation,unavailable:false};
    refreshRef.current(latest.turns,latest.generation);
   }else if(sent.status!=="ok"&&sent.status!=="excluded")throw new Error("text_thread");
  }catch{if(revision.current===epoch)setUnavailable(true);}
 };
 const reset=async()=>{
  if(!key)return true;
  const scope=current.current;
  if(scope?.key!==key||scope.loading)return false;
  const epoch=++revision.current;
  try{
   let generation=scope.generation;
   if(!generation){
    // Do not claim server deletion while offline or if the first load failed.
    const loaded=await threadRpc(businessId,"load");
    generation=loaded.generation??null;
    if(loaded.status!=="ok"||!generation)throw new Error("text_thread");
   }
   const cleared=await threadRpc(businessId,"reset",{p_generation:generation});
   if(revision.current!==epoch)return false;
   if(cleared.status==="stale"){
    const latest=await threadRpc(businessId,"load");
    if(revision.current!==epoch)return false;
    if(latest.status!=="ok"||!latest.generation||!latest.turns)throw new Error("text_thread");
    current.current={key,generation:latest.generation,loading:false,unavailable:false};
    refreshRef.current(latest.turns,latest.generation);
    return false;
   }
   if(cleared.status!=="ok"||!cleared.generation)throw new Error("text_thread");
   current.current={key,generation:cleared.generation,loading:false,unavailable:false};
   clearAiThreadSession(key);setUnavailable(false);
   return true;
  }catch{if(revision.current===epoch)setUnavailable(true);return false;}
 };
 return {generation:()=>current.current?.generation,restoring:!!key&&key!==loadedKey,unavailable,append,reset};
}
