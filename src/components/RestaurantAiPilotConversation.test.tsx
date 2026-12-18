import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantAiReport } from "@/components/RestaurantAiReport";
import i18n from "@/i18n";

const { invoke, rpc } = vi.hoisted(() => ({ invoke: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, functions:{ invoke } } }));
vi.mock("@/components/RestaurantAiWhatsApp",()=>({RestaurantAiWhatsApp:()=>null}));
const make = (enabled=true, agent=false, stock=false, realtime=false) => {
  const calls:string[]=[];
  invoke.mockImplementation(async (_: string, {body}: {body:{action:string}}) => {
    calls.push(body.action);
    if(body.action==="status") return {data:{enabled,agent,realtime}};
    if(body.action==="realtime")return {error:{context:{status:429,json:async()=>({error:"limit"})}}};
    if(body.action==="agent"&&stock) return {data:{kind:"stock_action",status:"ready",action:"add_stock",id:"stock-proposal",name:"Água",unit:"un",amount:10,before:2,after:12,linkedMenuStock:false}};
    if(body.action==="stock_apply") return {data:{status:"applied"}};
    if(body.action==="agent") return {data:{kind:"pdf",from:null,to:null}};
    if(body.action==="product_sales") return {data:{items:[{name:"Água 50 cl",quantity:3}]}};
    if(body.action==="sales_export") return {data:{rows:[{month:"2026-12",amount:5000,orders:2}],first_day:"2026-12-01",last_day:"2026-12-13",from:null,to:null}};
    if(body.action==="transcribe") return {data:{text:"J’ai acheté du riz."}};
    if(body.action==="preview") return {data:{draft:{kind:"purchase",date:"2026-12-13",supplier:"Sako",amount:2000,payment:"unpaid",description:null,
      lines:[{name:"Arroz",quantity:2,unit:"kg",total:2000}]},token:"test-token"}};
    if(body.action==="confirm") return {data:{status:"saved"}};
    return {data:{entries:[]}};
  });
  const tree=render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <RestaurantAiReport businessId="fake-pilot" embedded />
  </QueryClientProvider>);
  return { ...tree,calls };
};

it("aguarda a foto, mostra a prévia na mesma conversa e só confirma após clique", async () => {
  await i18n.changeLanguage("pt");
  const {container,calls}=make();
  await screen.findByRole("button",{name:"Anexar foto do recibo"});
  const field=screen.getByPlaceholderText("Pergunta, escreve uma compra ou anexa uma foto");
  fireEvent.change(field,{target:{value:"Vou-te mandar uma foto para dar entrada no stock."}});
  fireEvent.submit(field.closest("form")!);
  expect(await screen.findByText("Anexa a foto aqui. Vou mostrar-te a prévia antes de registar.")).toBeVisible();
  expect(calls).not.toContain("preview");
  fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[new File(["ficção"],"exemplo.png",{type:"image/png"})]}});
  fireEvent.submit(field.closest("form")!);
  await screen.findByText("Sako",{exact:true});
  expect(invoke).toHaveBeenCalledWith("itudoo-ai-ledger",{
    body:expect.objectContaining({action:"preview",businessId:"fake-pilot",note:"Vou-te mandar uma foto para dar entrada no stock.",
      photo:expect.stringContaining("data:image/png;base64,"),locale:"pt"}),
  });
  expect(calls).not.toContain("confirm");
  fireEvent.click(screen.getByRole("button",{name:"Confirmar e guardar"}));
  await screen.findByText("Registo confirmado. Podes consultá-lo no painel.");
  expect(invoke).toHaveBeenCalledWith("itudoo-ai-ledger",{body:{action:"confirm",businessId:"fake-pilot",token:"test-token"}});
});
it("não mostra anexos quando o piloto está desligado",async()=>{
  make(false);
  await waitFor(()=>expect(invoke).toHaveBeenCalledWith("itudoo-ai-ledger",{body:{action:"status",businessId:"fake-pilot"}}));
  expect(screen.queryByRole("button",{name:"Anexar foto do recibo"})).not.toBeInTheDocument();
});

it("grava, mostra a transcrição francesa editável e não grava uma compra sozinha", async () => {
  await i18n.changeLanguage("pt");
  const stop=vi.fn();
  const oldMedia=Object.getOwnPropertyDescriptor(navigator,"mediaDevices");
  const oldCreate=URL.createObjectURL, oldRevoke=URL.revokeObjectURL;
  const getUserMedia=vi.fn().mockResolvedValue({getTracks:()=>[{stop}]});
  Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia}});
  URL.createObjectURL=vi.fn().mockReturnValue("blob:preview"); URL.revokeObjectURL=vi.fn();
  class Recorder {
    static isTypeSupported(){return true}
    state="inactive";
    mimeType="audio/webm";
    ondataavailable?: (e:{data:Blob})=>void;
    onstop?: ()=>void;
    start(){this.state="recording"}
    stop(){this.state="inactive";this.ondataavailable?.({data:new Blob(["voice"],{type:"audio/webm"})});this.onstop?.()}
  }
  vi.stubGlobal("MediaRecorder",Recorder);
  try {
    const {calls}=make();
    const record=await screen.findByRole("button",{name:"Gravar voz"});
    await act(async()=>{fireEvent.click(record)});
    fireEvent.click(await screen.findByRole("button",{name:"Parar gravação"}));
    expect(stop).toHaveBeenCalled();
    expect(calls).not.toContain("transcribe");
    fireEvent.click(await screen.findByRole("button",{name:"Transcrever"}));
    const input=await screen.findByLabelText("Transcription") as HTMLInputElement;
    expect(input.value).toBe("J’ai acheté du riz.");
    expect(invoke).toHaveBeenCalledWith("itudoo-ai-ledger",{body:{action:"transcribe",businessId:"fake-pilot",audio:expect.stringContaining("data:audio/webm;base64,"),locale:"auto"}});
    expect(calls).not.toContain("preview");
    expect(calls).not.toContain("confirm");
    expect(await screen.findByPlaceholderText("Pose une question, saisis un achat ou joins une photo")).toBeVisible();
  }finally{
    cleanup(); vi.unstubAllGlobals(); URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;
    if(oldMedia)Object.defineProperty(navigator,"mediaDevices",oldMedia);else Reflect.deleteProperty(navigator,"mediaDevices");
  }
});

it.each([
 ["Cria um PDF com todas as minhas vendas","Descarregar PDF"],
 ["Génère un PDF de toutes mes ventes","Télécharger le PDF"],
 ["Create a PDF of all my sales","Download PDF"],
])("gera o PDF no idioma da mensagem sem seletor (%s)",async(question,button)=>{
 await i18n.changeLanguage("pt");
 make();
 const field=await screen.findByPlaceholderText("Pergunta, escreve uma compra ou anexa uma foto");
 fireEvent.change(field,{target:{value:question}});
 fireEvent.submit(field.closest("form")!);
 expect(await screen.findByRole("button",{name:button},{timeout:2500})).toBeVisible();
 expect(invoke).toHaveBeenCalledWith("itudoo-ai-ledger",{body:{action:"sales_export",businessId:"fake-pilot",from:null,to:null}});
 expect(screen.queryByRole("button",{name:"Français"})).not.toBeInTheDocument();
});

it("responde ao exemplo do Ak House com unidades em vez das vendas gerais",async()=>{
 await i18n.changeLanguage("pt");
 const {calls}=make();
 const field=await screen.findByPlaceholderText("Pergunta, escreve uma compra ou anexa uma foto");
 fireEvent.change(field,{target:{value:"quantos de agua eu vende hoje"}});
 fireEvent.submit(field.closest("form")!);
 expect(await screen.findByText(/unidades vendidas de/)).toBeVisible();
 expect(screen.getByText("3",{selector:"strong"})).toBeVisible();
 fireEvent.click(screen.getByText("Ver detalhes"));
 expect(screen.getByText("Água 50 cl")).toBeVisible();
 expect(calls).toContain("product_sales");
 expect(calls).not.toContain("explain_summary");
 expect(rpc).not.toHaveBeenCalled();
});

it("envia a conversa para a OpenAI e executa só a ferramenta de PDF devolvida",async()=>{
 await i18n.changeLanguage("pt");
 const {calls}=make(true,true);
 const field=await screen.findByPlaceholderText("Pergunta, escreve uma compra ou anexa uma foto");
 fireEvent.change(field,{target:{value:"Podes juntar as minhas vendas num ficheiro?"}});
 fireEvent.submit(field.closest("form")!);
 expect(await screen.findByRole("button",{name:/descarregar.*pdf/i})).toBeVisible();
 expect(calls.filter(x=>["agent","sales_export","confirm"].includes(x))).toEqual(["agent","sales_export"]);
});

it("só aplica uma alteração de stock depois do botão de confirmação",async()=>{
 await i18n.changeLanguage("pt");
 const {calls}=make(true,true,true);
 const field=await screen.findByPlaceholderText("Pergunta, escreve uma compra ou anexa uma foto");
 fireEvent.change(field,{target:{value:"Adiciona 10 ao stock de «Água»."}});
 fireEvent.submit(field.closest("form")!);
 expect(await screen.findByText("2 → 12 un")).toBeVisible();
 expect(calls).not.toContain("stock_apply");
 fireEvent.click(screen.getByRole("button",{name:"Confirmar e guardar"}));
 expect(await screen.findByText("Alteração registada.")).toBeVisible();
 expect(invoke).toHaveBeenCalledWith("itudoo-ai-ledger",{body:{action:"stock_apply",businessId:"fake-pilot",id:"stock-proposal"}});
});

it("mostra só o aviso correto quando a voz ao vivo atinge o limite do piloto",async()=>{
 await i18n.changeLanguage("pt");
 const prior=Object.getOwnPropertyDescriptor(navigator,"mediaDevices");
 const track={stop:vi.fn()};
 Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}});
 vi.stubGlobal("RTCPeerConnection",class {
  localDescription={sdp:"v=0\r\nm=audio 9 x\r\n"};
  addTrack(){}
  close(){}
  createOffer(){return Promise.resolve(this.localDescription)}
  setLocalDescription(){return Promise.resolve()}
  createDataChannel(){return {close(){}}}
 });
 try{
  make(true,false,false,true);
  fireEvent.click(await screen.findByRole("button",{name:"Voz ao vivo"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("O limite diário do piloto foi atingido. Volta a tentar depois das 08:00, hora de Bissau.");
  expect(screen.queryByText(/verifica o microfone|OpenAI não terminou/i)).not.toBeInTheDocument();
  expect(track.stop).toHaveBeenCalledTimes(1);
 }finally{
  cleanup();
  vi.unstubAllGlobals();
  if(prior)Object.defineProperty(navigator,"mediaDevices",prior);else Reflect.deleteProperty(navigator,"mediaDevices");
 }
});

it("recupera o arquivo por texto no painel sem chamar a OpenAI ou gravar o conteúdo", async () => {
 await i18n.changeLanguage("pt");
 invoke.mockClear();rpc.mockClear();
 const id="68acd885-2cde-44c9-b174-2525a9091b7d";
 const owner="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
 invoke.mockResolvedValue({data:{enabled:true,phase1:true}});
 rpc.mockImplementation(async(name)=>{
  if(name==="itudoo_ai_stock_batch_receipts")return {data:[]};
  if(name==="itudoo_ai_text_thread")return {data:{status:"ok",generation:owner,turns:[]}};
  if(name==="itudoo_ai_recall_day")return {data:{enabled:true,items:[{question:"Adiciona dois sumos",answer:"Era uma proposta."}]}};
  throw Error("Unexpected write or lookup: "+name);
 });
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
  <RestaurantAiReport businessId={id} threadOwnerId={owner} language="pt" embedded />
 </QueryClientProvider>);
 const field=await screen.findByPlaceholderText("Faz uma pergunta, pede uma ação ou anexa uma foto");
 await waitFor(()=>expect(field).not.toBeDisabled());
 fireEvent.change(field,{target:{value:"Do que falámos 2026-12-17?"}});
 fireEvent.submit(field.closest("form")!);
 expect(await screen.findByText(/Era uma proposta/)).toBeVisible();
 expect(rpc).toHaveBeenCalledWith("itudoo_ai_recall_day",{p_business_id:id,p_day:"2026-12-17"});
 expect(rpc.mock.calls.map(([name])=>name)).toEqual(["itudoo_ai_stock_batch_receipts","itudoo_ai_text_thread","itudoo_ai_recall_day"]);
 expect(invoke.mock.calls.map(([,args])=>args.body.action)).toEqual(["status"]);
});
