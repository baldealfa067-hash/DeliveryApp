import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { cleanup,fireEvent,render,screen,waitFor } from "@testing-library/react";
import { afterEach,expect,it,vi } from "vitest";
import { RestaurantAiPhase1,voiceStockPlan,targetMarketQuantity,type Phase1Command } from "./RestaurantAiPhase1";
import { phase1Clarification } from "@/lib/itudoo-ai-phase1-copy";
import { authorizePhase1Proposal } from "../../supabase/functions/_shared/itudoo-ai-phase1";
const {rpc,invoke,from}=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn(),invoke:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{from,rpc,functions:{invoke}}}));
afterEach(()=>{cleanup();vi.clearAllMocks()});
const setup=(command:Phase1Command)=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><RestaurantAiPhase1 businessId="synthetic" command={command} onBusy={()=>{}} language="pt"/></QueryClientProvider>);
const saveDraft=async()=>fireEvent.click(await screen.findByRole("button",{name:"Confirmar e guardar rascunho"}));
const saveEdit=async()=>fireEvent.click(await screen.findByRole("button",{name:"Confirmar alterações ao rascunho"}));
const writesOnly=()=>rpc.mock.calls.filter(([name])=>!["itudoo_ai_stock_batch_receipts","itudoo_ai_suggest_market_draft"].includes(name));
const day="2026-12-16";
it("texto prepara dois produtos e só grava após uma confirmação",async()=>{
 invoke.mockResolvedValueOnce({data:{intent:"stock",planned_on:day,lines:[
  {name:"Água fictícia",operation:"add_stock",quantity:2,unit:"un",uncertain:false}, {name:"Arroz fictício",operation:"add_stock",quantity:3,unit:"kg",uncertain:false}
 ]}});
 const lines=[{name:"Água fictícia",line:1,status:"ready",before:10,after:12},{name:"Arroz fictício",line:2,status:"ready",before:20,after:23}];
 rpc.mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:{status:name==="itudoo_ai_apply_stock_batch"?"applied":"ready",id:"batch",lines}}));
 setup({id:"cmd",message:"Adiciona ao stock Água fictícia e Arroz fictício",locale:"pt"});
 const button=await screen.findByRole("button",{name:"Confirmar todas as alterações"});
 expect(rpc.mock.calls.filter(([name])=>name==="itudoo_ai_apply_stock_batch")).toHaveLength(0);
 fireEvent.click(button);await screen.findByText(/Todas as linhas foram aplicadas/);
 expect(rpc.mock.calls.filter(([name])=>name==="itudoo_ai_apply_stock_batch")).toEqual([["itudoo_ai_apply_stock_batch",{p_business_id:"synthetic",p_batch_id:"batch"}]]);
});
it("foto com linha incerta não passa automaticamente e permite resolver produto no formulário",async()=>{
 invoke.mockResolvedValueOnce({data:{intent:"stock",planned_on:day,lines:[{name:"",operation:"add_stock",quantity:null,unit:"",uncertain:true}]}});
 rpc.mockResolvedValue({data:[]});
 setup({id:"img",message:"Adiciona estas linhas ao stock",locale:"pt",photo:new File(["fixture"],"synthetic.png",{type:"image/png"})});
 expect(await screen.findByRole("checkbox",{name:"Dados revistos"})).toBeVisible();
 expect(screen.getByRole("button",{name:"Verificar linhas"})).toBeDisabled();
 expect(rpc.mock.calls.some(([name])=>name==="itudoo_ai_prepare_stock_batch")).toBe(false);
 fireEvent.change(screen.getByLabelText("Alteração"),{target:{value:"create_stock"}});
 expect(screen.getByLabelText("Tipo de produto")).toBeVisible();
});
it("a lista automática cria só o rascunho e dá a opção de apagá-lo",async()=>{
 invoke.mockResolvedValueOnce({data:{intent:"market",planned_on:day,automatic:true,lines:[]}});
 rpc.mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:name==="itudoo_ai_suggest_market_draft"?{status:"preview",lines:[{name:"Água",quantity:2}]}:name==="itudoo_ai_delete_market_draft"?{status:"deleted"}:{status:"draft",list_id:"draft",date:day,lines:[{name:"Água",quantity:2}],criterion:{kind:"recent_sales_cover"}}}));
 setup({id:"draft-command",message:"Prepara a Lista de Feira de hoje",locale:"pt"});
 await screen.findByDisplayValue("Água");
 expect(writesOnly()).toEqual([]);
 await saveDraft();
 const button=await screen.findByRole("button",{name:"Apagar rascunho"});
 const writes=writesOnly();
 expect(writes).toEqual([["itudoo_ai_create_market_draft",{p_business_id:"synthetic",p_request_id:"draft-command",p_date:day,p_auto:false,p_supplier_name:null,p_items:[{name:"Água",quantity:2,unit:null,category:"kitchen",line_total:null}]}]]);
 fireEvent.click(button);
 expect(writesOnly()).toHaveLength(1);
 fireEvent.click(await screen.findByRole("button",{name:"Confirmar eliminação do rascunho"}));
 await screen.findByText(/Rascunho apagado/);
 await waitFor(()=>expect(rpc).toHaveBeenCalledWith("itudoo_ai_delete_market_draft",{p_business_id:"synthetic",p_list_id:"draft"}));
});
it("trata citações, compras e pedidos hipotéticos como não-execução, e a voz só permite proposta",()=>{
 expect(authorizePhase1Proposal("Como crio uma lista de compras?","explicit","crio uma lista de compras")).toBe(false);
 expect(authorizePhase1Proposal("«Cria uma lista de compras»","explicit","cria uma lista de compras")).toBe(false);
 expect(authorizePhase1Proposal("Não cries uma lista de compras","explicit","cries uma lista de compras")).toBe(false);
 expect(authorizePhase1Proposal("Adiciona ao stock o que já comprei","explicit","adiciona ao stock")).toBe(false);
 expect(authorizePhase1Proposal("Gostava de ter a nossa folha semanal preparada","explicit","a nossa folha semanal preparada")).toBe(true);
 expect(authorizePhase1Proposal("Vendas de ontem","explicit","cria uma lista")).toBe(false);
 expect(authorizePhase1Proposal("Gostava de ter a nossa folha semanal preparada","none","a nossa folha semanal preparada")).toBe(false);
 expect(voiceStockPlan([{operation:"create_stock",name:"novo"}],day)).toBeNull();
 expect(voiceStockPlan([{operation:"add_stock",name:"Água",quantity:2,uncertain:false}],day)?.lines).toHaveLength(1);
});

it("se não percebe, admite; se só falta um dado, faz a pergunta específica",()=>{
 expect(phase1Clarification(null,"pt")).toMatch(/^Não consegui perceber/);
 expect(phase1Clarification("Qual é o dado ou a alteração que queres?","pt")).toMatch(/^Não consegui perceber/);
 expect(phase1Clarification("Qual é o nome do fornecedor?","pt")).toBe("Qual é o nome do fornecedor?");
});

it("leva o mesmo rascunho de uma mensagem à seguinte e limpa a referência numa conversa nova",async()=>{
 const water=(quantity:number)=>({name:"Água",quantity,unit:"un",category:"kitchen"});
 const edit=(operation:"set"|"subtract",quantity:number)=>({name:"Água",operation,quantity,unit:null,category:null});
 const draft=(quantity:number)=>({status:"draft",list_id:"same-list",date:day,lines:[water(quantity)],focus:"Água"});
 invoke.mockReset().mockResolvedValueOnce({data:{intent:"market",planned_on:day,automatic:true,lines:[]}})
  .mockResolvedValueOnce({data:{intent:"market_edit",edits:[edit("set",2)]}})
  .mockResolvedValueOnce({data:{intent:"market_edit",edits:[edit("subtract",1)]}})
  .mockResolvedValueOnce({data:{intent:"clarify",message:null}});
 rpc.mockReset().mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:name==="itudoo_ai_suggest_market_draft"?{status:"preview",lines:[water(3)]}:draft(3)}));
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const panel=(command:Phase1Command|null)=><QueryClientProvider client={client}><RestaurantAiPhase1 businessId="synthetic" command={command} onBusy={()=>{}} language="pt"/></QueryClientProvider>;
 const view=render(panel({id:"create",message:"Cria uma lista",locale:"pt"}));
 await saveDraft();
 await screen.findByText("Água: 3 un");
 rpc.mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:draft(2)}));
 view.rerender(panel({id:"add",message:"Põe duas águas",locale:"pt"}));
 await screen.findByText(/Água: 2 un ·/);
 expect(writesOnly()).toHaveLength(1);
 await saveEdit();
 await screen.findByText("Água: 2 un");
 expect(invoke.mock.calls[1][1].body.marketContext.items).toEqual([ {name:"Água",quantity:3,category:"kitchen"} ]);
 rpc.mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:draft(1)}));
 view.rerender(panel({id:"subtract",message:"Tira uma",locale:"pt"}));
 await screen.findByText(/Água: 1 un ·/);
 expect(writesOnly()).toHaveLength(2);
 await saveEdit();
 await screen.findByText("Água: 1 un");
 const writes=writesOnly();
 expect(writes.map(([name,args])=>[name,args.p_list_id??null])).toEqual([
  ["itudoo_ai_create_market_draft",null],["itudoo_ai_edit_market_draft","same-list"],["itudoo_ai_edit_market_draft","same-list"],
 ]);
 expect(writes[2][1].p_before).toEqual([water(2)]);
 expect(invoke.mock.calls[2][1].body.marketContext.focus).toBe("Água");
 view.rerender(panel(null));
 view.rerender(panel({id:"new-thread",message:"Tira uma",locale:"pt"}));
 await waitFor(()=>expect(invoke.mock.calls[3][1].body).not.toHaveProperty("marketContext"));
});

it("sem sugestões automáticas, usa a próxima mensagem para guardar o primeiro artigo",async()=>{
 invoke.mockReset().mockResolvedValueOnce({data:{intent:"market",planned_on:day,automatic:true,lines:[]}})
  .mockResolvedValueOnce({data:{intent:"market_edit",edits:[{name:"Água",operation:"set",quantity:2,unit:null,category:null}]}});
 rpc.mockReset().mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:name==="itudoo_ai_suggest_market_draft"?
  {status:"empty"}:{status:"draft",list_id:"new-list",date:day,lines:[{name:"Água",quantity:2,unit:"un"}]}}));
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const panel=(command:Phase1Command)=><QueryClientProvider client={client}><RestaurantAiPhase1 businessId="synthetic" command={command} onBusy={()=>{}} language="pt"/></QueryClientProvider>;
 const view=render(panel({id:"create",message:"Cria uma lista",locale:"pt"}));
 await screen.findByText(/Não há dados suficientes/);
 view.rerender(panel({id:"add",message:"Põe duas águas",locale:"pt"}));
 await screen.findByDisplayValue("Água");
 expect(writesOnly()).toEqual([]);
 await saveDraft();
 await screen.findByText("Água: 2 un");
 expect(invoke.mock.calls[1][1].body.marketContext).toEqual({items:[],focus:null});
 expect(rpc.mock.calls.filter(([name])=>name==="itudoo_ai_edit_market_draft")).toHaveLength(0);
 expect(rpc.mock.calls.find(([name,args])=>name==="itudoo_ai_create_market_draft"&&!args.p_auto)?.[1].p_items)
  .toEqual([{name:"Água",quantity:2,unit:null,category:"kitchen",line_total:null}]);
});

it("recorda o bidão ainda não resolvido e mantém o nome enquanto a quantidade muda",async()=>{
 invoke.mockReset().mockResolvedValueOnce({data:{intent:"market",planned_on:day,automatic:false,lines:[
  {name:"Bidões de água",operation:"list_item",quantity:null,uncertain:true},
 ]}});
 rpc.mockReset().mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:
   {status:"needs_input",issues:[{line:1,reason:"unknown_product"}]}}));
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const panel=(command:Phase1Command|null)=><QueryClientProvider client={client}><RestaurantAiPhase1 businessId="synthetic" command={command} onBusy={()=>{}} language="pt"/></QueryClientProvider>;
 const view=render(panel({id:"a",message:"Cria uma ficha de compras dos bidões de água",locale:"pt"}));
 await screen.findByText("Que quantidade queres para o produto abaixo?");
 view.rerender(panel({id:"b",message:"Pra a quantidade eu quero dois.",locale:"pt"}));
 await screen.findByDisplayValue("2");
 expect(writesOnly()).toEqual([]);
 await saveDraft();
 await screen.findByText("Não encontrei esse produto no catálogo. Qual é o nome no painel?");
 expect(screen.getByDisplayValue("Bidões de água")).toBeVisible();
 expect(screen.getByDisplayValue("2")).toBeVisible();
 view.rerender(panel({id:"c",message:"Agora eu quero que você reduza a quantidade para 1.",locale:"pt"}));
 expect(await screen.findByDisplayValue("1")).toBeVisible();
 expect(writesOnly()).toHaveLength(1);
 await saveDraft();
 await waitFor(()=>expect(rpc.mock.calls.filter(([name])=>name==="itudoo_ai_create_market_draft").map(([,args])=>args.p_items[0].quantity)).toEqual([2,1]));
 expect(invoke).toHaveBeenCalledTimes(1);
 expect(rpc.mock.calls.every(([name])=>["itudoo_ai_stock_batch_receipts","itudoo_ai_create_market_draft"].includes(name))).toBe(true);
});
it("aceita só quantidade-alvo explícita, e nunca confunde reduzir por uma quantidade com reduzir para ela",()=>{
 expect(targetMarketQuantity("Pra a quantidade eu quero dois.")).toBe(2);
 expect(targetMarketQuantity("Agora eu quero que você reduza a quantidade para 1.")).toBe(1);
 expect(targetMarketQuantity("deixa em dois")).toBeNull();
 expect(targetMarketQuantity("reduz a quantidade em 2")).toBeNull();
 expect(targetMarketQuantity("não reduz a quantidade para 1")).toBeNull();
 expect(targetMarketQuantity("regista duas compras")).toBeNull();
 expect(targetMarketQuantity("reduis la quantité à 2")).toBe(2);
 expect(targetMarketQuantity("set the quantity to 2")).toBe(2);
});

it.each(["Duas unidades.", "Quero dois sumos"])("mantém o sumo, deixa o dono escolher a variante e aguarda confirmação (%s)",async message=>{
 const juice="Jus de maracuja naturel";
 const choice=juice+" (2)";
 const query={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),or:vi.fn().mockReturnThis(),
  order:vi.fn().mockResolvedValue({data:[juice,choice,"Sumol","Consumo"].map(name=>({name}))})};
 from.mockReturnValue(query);
 invoke.mockReset().mockResolvedValueOnce({data:{intent:"market",planned_on:day,automatic:false,lines:[
  {name:"Sumo",operation:"list_item",quantity:null,category:"bar",uncertain:true},
 ]}});
 rpc.mockReset().mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:
  {status:"draft",list_id:"juice",date:day,lines:[{name:choice,quantity:2,unit:"un"}]}}));
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const panel=(command:Phase1Command)=><QueryClientProvider client={client}><RestaurantAiPhase1 businessId="synthetic" command={command} onBusy={()=>{}} language="pt"/></QueryClientProvider>;
 const view=render(panel({id:"first",message:"Quero comprar sumo",locale:"pt"}));
 await screen.findByText("Que quantidade queres para o produto abaixo?");
 view.rerender(panel({id:"qty",message,locale:"pt"}));
 await screen.findByDisplayValue("2");
 expect(screen.getByDisplayValue("Sumo")).toBeVisible();
 expect(query.eq).toHaveBeenCalledWith("business_id","synthetic");
 expect(screen.queryByRole("button",{name:"Sumol"})).toBeNull();
 expect(await screen.findByRole("button",{name:juice})).toHaveAttribute("aria-pressed","false");
 fireEvent.click(screen.getByRole("button",{name:choice}));
 expect(screen.getByDisplayValue(choice)).toBeVisible();
 expect(invoke).toHaveBeenCalledTimes(1);
 expect(writesOnly()).toEqual([]);
 await saveDraft();
 await screen.findByText(choice+": 2 un");
 expect(writesOnly()).toEqual([["itudoo_ai_create_market_draft",{
  p_business_id:"synthetic",p_request_id:"qty",p_date:day,p_auto:false,p_supplier_name:null,
  p_items:[{name:choice,quantity:2,unit:message.startsWith("Duas")?"un":null,category:"bar",line_total:null}],
 }]]);
});
