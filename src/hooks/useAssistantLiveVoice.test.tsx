import {act, renderHook} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {useAssistantLiveVoice} from "./useAssistantLiveVoice";
const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{functions:{invoke}}}));
const media=Object.getOwnPropertyDescriptor(navigator,"mediaDevices");
class Channel {
  readyState="open";
  onmessage: ((event:{data:string})=>Promise<void>)|null=null;
  send=vi.fn();
  close=vi.fn();
  emit(type:string,data:object={}){return this.onmessage?.({data:JSON.stringify({type,...data})})}
}
class Peer {
  static current:Peer;
  channel=new Channel();
  connectionState="new";
  onconnectionstatechange:(()=>void)|null=null;
  ontrack:unknown;
  localDescription={sdp:"v=0\r\nm=audio 9 x\r\n"};
  addTrack=vi.fn();
  close=vi.fn();
  createOffer=vi.fn(async()=>this.localDescription);
  setLocalDescription=vi.fn(async()=>{});
  setRemoteDescription=vi.fn(async()=>{});
  createDataChannel(){return this.channel}
  constructor(){Peer.current=this}
  state(state:string){this.connectionState=state;this.onconnectionstatechange?.();}
}
afterEach(()=>{
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if(media)Object.defineProperty(navigator,"mediaDevices",media);else Reflect.deleteProperty(navigator,"mediaDevices");
});
function setup(){
  const track={stop:vi.fn(),enabled:true};
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
  Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:vi.fn(async()=>stream)}});
  vi.stubGlobal("RTCPeerConnection",Peer);
  vi.stubGlobal("Audio",class{autoplay=false;srcObject=null;pause=vi.fn();play=vi.fn(async()=>{})});
  invoke.mockResolvedValue({data:{sdp:"v=0\r\n"}});
  const pdf=vi.fn(async()=>true);
  const hook=renderHook(({locale}:{locale:string})=>useAssistantLiveVoice("house",locale,pdf),{initialProps:{locale:"pt"}});
  return {hook,pdf,track};
}
it("keeps two turns and a brief disconnect on the same call, and allows a language change",async()=>{
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 expect(hook.result.current.status).toBe("live");
 for(let i=0;i<2;i++){
   await act(async()=>{await pc.channel.emit("input_audio_buffer.speech_started")});
   expect(hook.result.current.phase).toBe("hearing");
   await act(async()=>{await pc.channel.emit("input_audio_buffer.speech_stopped")});
   expect(hook.result.current.phase).toBe("thinking");
   await act(async()=>{await pc.channel.emit("response.created");await pc.channel.emit("output_audio_buffer.started",{response_id:"r"+i})});
   expect(hook.result.current.phase).toBe("speaking");
   expect(track.enabled).toBe(false);
   await act(async()=>{
     await pc.channel.emit("response.done",{response:{status:"completed"}});
     await pc.channel.emit("input_audio_buffer.speech_started");
     await pc.channel.emit("input_audio_buffer.speech_stopped");
     await pc.channel.emit("output_audio_buffer.stopped",{response_id:"stale"});
   });
   expect(hook.result.current.phase).toBe("speaking");
   expect(track.enabled).toBe(false);
   await act(async()=>{await pc.channel.emit("output_audio_buffer.stopped",{response_id:"r"+i})});
   expect(track.enabled).toBe(true);
   expect(hook.result.current.phase).toBe("listening");
 }
 act(()=>pc.state("disconnected"));act(()=>pc.state("connected"));
 hook.rerender({locale:"fr"});
 expect(hook.result.current.status).toBe("live");
 expect(pc.close).not.toHaveBeenCalled();
 act(()=>hook.result.current.stop());
 expect(track.stop).toHaveBeenCalledTimes(1);
});
it("joins a completed PDF tool result to the conversation once and only once",async()=>{
 const {hook,pdf}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 await act(async()=>{
   await pc.channel.emit("response.created");
   const payload={name:"sales_pdf",call_id:"call_unique",arguments:JSON.stringify({from:null,to:null,language:"fr"})};
   await pc.channel.emit("response.function_call_arguments.done",payload);
   await pc.channel.emit("response.function_call_arguments.done",payload);
 });
 expect(pdf).toHaveBeenCalledTimes(1);
 expect(pc.channel.send).toHaveBeenCalledTimes(1);
 expect(JSON.parse(pc.channel.send.mock.calls[0][0]).item).toMatchObject({call_id:"call_unique",output:'{"created":true}'});
 await act(async()=>{await pc.channel.emit("response.done",{response:{status:"completed"}})});
 expect(JSON.parse(pc.channel.send.mock.calls[1][0]).type).toBe("response.create");
 hook.unmount();
});

it.each([
  [429, "limit", "limit"],
  [429, "gateway", "startup"],
  [502, "provider", "startup"],
])("classifies an HTTP %s startup error with body %s",async(status,reason,issue)=>{
 const {hook,track}=setup();
 const context={status,json:async()=>({error:reason})};
 invoke.mockResolvedValueOnce({error:{context}});
 await act(async()=>hook.result.current.start());
 expect(hook.result.current.status).toBe("error");
 expect(hook.result.current.issue).toBe(issue);
 expect(track.stop).toHaveBeenCalledTimes(1);
 expect(Peer.current.setRemoteDescription).not.toHaveBeenCalled();
 hook.unmount();
});
it("only reports the microphone when browser permission fails",async()=>{
 const {hook}=setup();
 vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(new DOMException("denied","NotAllowedError"));
 invoke.mockClear();
 await act(async()=>hook.result.current.start());
 expect(hook.result.current.issue).toBe("microphone");
 expect(invoke).not.toHaveBeenCalled();
 hook.unmount();
});

it("distinguishes a truncated reply and restores the microphone after playback",async()=>{
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 await act(async()=>{
  await pc.channel.emit("response.created");
  await pc.channel.emit("output_audio_buffer.started",{response_id:"r-cut"});
  await pc.channel.emit("response.done",{response:{status:"incomplete",status_details:{reason:"max_output_tokens"}}});
 });
 expect(hook.result.current.issue).toBe("response_length");
 expect(hook.result.current.status).toBe("live");
 expect(track.enabled).toBe(false);
 expect(pc.channel.send).not.toHaveBeenCalled();
 await act(async()=>{await pc.channel.emit("output_audio_buffer.stopped",{response_id:"r-cut"})});
 expect(track.enabled).toBe(true);
 await act(async()=>{await pc.channel.emit("input_audio_buffer.speech_started")});
 expect(hook.result.current.issue).toBeNull();
 expect(hook.result.current.phase).toBe("hearing");
 hook.unmount();
});

it("answers a historical voice question via a scoped read-only report and ignores a supplied tenant",async()=>{
 const {hook,pdf}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 const metrics={recorded_sales:42500,order_count:6};
 invoke.mockResolvedValueOnce({data:{ok:true,topic:"sales",from:"2026-12-03",to:"2026-12-16",metrics}});
 const args={topic:"sales",from:"2026-12-03",to:"2026-12-16",name:null,businessId:"different-house",action:"stock_apply"};
 await act(async()=>{
   await pc.channel.emit("response.created");
   await pc.channel.emit("response.function_call_arguments.done",{name:"restaurant_report",call_id:"historic",arguments:JSON.stringify(args)});
 });
 expect(invoke).toHaveBeenLastCalledWith("itudoo-ai-ledger",{body:{action:"voice_report",businessId:"house",topic:"sales",from:"2026-12-03",to:"2026-12-16",name:null}});
 expect(pdf).not.toHaveBeenCalled();
 expect(pc.channel.send).toHaveBeenCalledTimes(1);
 expect(JSON.parse(JSON.parse(pc.channel.send.mock.calls[0][0]).item.output).metrics).toEqual(metrics);
 await act(async()=>{await pc.channel.emit("response.done",{response:{status:"completed"}})});
 expect(JSON.parse(pc.channel.send.mock.calls[1][0]).type).toBe("response.create");
 hook.unmount();
});

it("finishes playback past two minutes even if generation finished earlier",async()=>{
 vi.useFakeTimers();
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>{pc.state("connected");vi.advanceTimersByTime(119000)});
 await act(async()=>{
  await pc.channel.emit("response.created",{response:{id:"final"}});
  await pc.channel.emit("output_audio_buffer.started",{response_id:"final"});
  await pc.channel.emit("response.done",{response:{id:"final",status:"completed"}});
  vi.advanceTimersByTime(9000);
  await pc.channel.emit("output_audio_buffer.stopped",{response_id:"old"});
  vi.advanceTimersByTime(1000);
 });
 expect(hook.result.current.phase).toBe("speaking");
 expect(pc.close).not.toHaveBeenCalled();
 await act(async()=>{await pc.channel.emit("output_audio_buffer.stopped",{response_id:"final"})});
 expect(track.enabled).toBe(false);
 act(()=>vi.advanceTimersByTime(500));
 expect(hook.result.current.status).toBe("ended");
 expect(track.stop).toHaveBeenCalledTimes(1);
 hook.unmount();
});

it("waits for speech, a pending report and its audio reply at the deadline",async()=>{
 vi.useFakeTimers();
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>{pc.state("connected");vi.advanceTimersByTime(119900)});
 await act(async()=>{
  await pc.channel.emit("input_audio_buffer.speech_started");
  vi.advanceTimersByTime(2000);
  expect(track.enabled).toBe(true);
  await pc.channel.emit("input_audio_buffer.speech_stopped");
  vi.advanceTimersByTime(1500);
  expect(track.enabled).toBe(false);
  await pc.channel.emit("response.created");
  let release!:()=>void;
  invoke.mockReturnValueOnce(new Promise(resolve=>{release=()=>resolve({data:{ok:true}})}));
  const report=pc.channel.emit("response.function_call_arguments.done",{name:"restaurant_report",call_id:"last",arguments:JSON.stringify({topic:"sales",from:null,to:null,name:null})});
  await pc.channel.emit("response.done");
  vi.advanceTimersByTime(5000);
  release();await report;
  vi.advanceTimersByTime(2000);
  expect(JSON.parse(pc.channel.send.mock.calls[1][0]).type).toBe("response.create");
  await pc.channel.emit("response.created");
  vi.advanceTimersByTime(1500);
  await pc.channel.emit("output_audio_buffer.started");
  await pc.channel.emit("output_audio_buffer.stopped");
  await pc.channel.emit("response.done");
  vi.advanceTimersByTime(500);
 });
 expect(hook.result.current.status).toBe("ended");
 hook.unmount();
});

it.each([false,true])("closes idle or stalled sessions (stalled %s)",async stalled=>{
 vi.useFakeTimers();
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 if(stalled)await act(async()=>{await pc.channel.emit("response.created")});
 act(()=>vi.advanceTimersByTime(stalled?240000:120500));
 expect(hook.result.current.status).toBe("ended");
 expect(track.stop).toHaveBeenCalledTimes(1);
 hook.unmount();
});

it("returns to listening when playback stops before the matching completion",async()=>{
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 await act(async()=>{
  await pc.channel.emit("response.created",{response:{id:"turn"}});
  await pc.channel.emit("output_audio_buffer.started",{response_id:"turn"});
  await pc.channel.emit("output_audio_buffer.stopped",{response_id:"turn"});
  await pc.channel.emit("response.done",{response:{id:"stale",status:"completed"}});
 });
 expect(track.enabled).toBe(false);
 expect(hook.result.current.phase).toBe("thinking");
 await act(async()=>{await pc.channel.emit("response.done",{response:{id:"turn",status:"completed"}})});
 expect(hook.result.current.phase).toBe("listening");
 expect(track.enabled).toBe(true);
 await act(async()=>{await pc.channel.emit("input_audio_buffer.speech_started")});
 expect(hook.result.current.phase).toBe("hearing");
 hook.unmount();
});

it.each([true,false])("recovers from missing drain safely (acknowledged: %s)",async confirmed=>{
 vi.useFakeTimers();
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 await act(async()=>{
  await pc.channel.emit("response.created",{response:{id:"turn"}});
  await pc.channel.emit("output_audio_buffer.started",{response_id:"turn"});
  await pc.channel.emit("response.done",{response:{id:"turn",status:"completed"}});
 });
 act(()=>vi.advanceTimersByTime(29999));
 expect(track.enabled).toBe(false);
 expect(pc.channel.send).not.toHaveBeenCalled();
 act(()=>vi.advanceTimersByTime(1));
 expect(pc.channel.send).toHaveBeenCalledWith(JSON.stringify({type:"output_audio_buffer.clear"}));
 expect(track.enabled).toBe(false);
 if(confirmed){
  await act(async()=>{await pc.channel.emit("output_audio_buffer.cleared",{response_id:"turn"})});
  act(()=>vi.advanceTimersByTime(5000));
  expect(hook.result.current.status).toBe("live");
  expect(hook.result.current.phase).toBe("listening");
  expect(track.enabled).toBe(true);
 }else{
  act(()=>vi.advanceTimersByTime(5000));
  expect(hook.result.current.status).toBe("error");
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(track.enabled).toBe(false);
 }
 hook.unmount();
});

it("does not stay stuck once playback has stopped if the final completion is missing",async()=>{
 vi.useFakeTimers();
 const {hook,track}=setup();
 await act(async()=>hook.result.current.start());
 const pc=Peer.current;
 act(()=>pc.state("connected"));
 await act(async()=>{
  await pc.channel.emit("response.created",{response:{id:"turn"}});
  await pc.channel.emit("output_audio_buffer.started",{response_id:"turn"});
  await pc.channel.emit("output_audio_buffer.stopped",{response_id:"turn"});
 });
 act(()=>vi.advanceTimersByTime(12000));
 expect(hook.result.current.status).toBe("error");
 expect(track.stop).toHaveBeenCalledTimes(1);
 hook.unmount();
});
