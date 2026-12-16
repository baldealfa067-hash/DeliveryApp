import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { cleanup,fireEvent,render,screen,waitFor } from "@testing-library/react";
import { afterEach,expect,it,vi } from "vitest";
import { RestaurantAiPhase1,voiceStockPlan,type Phase1Command } from "./RestaurantAiPhase1";
import { phase1Clarification } from "@/lib/itudoo-ai-phase1-copy";
import { authorizePhase1Proposal } from "../../supabase/functions/_shared/itudoo-ai-phase1";
const {rpc,invoke}=vi.hoisted(()=>({rpc:vi.fn(),invoke:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc,functions:{invoke}}}));
afterEach(()=>{cleanup();vi.clearAllMocks()});
const setup=(command:Phase1Command)=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><RestaurantAiPhase1 businessId="synthetic" command={command} onBusy={()=>{}} language="pt"/></QueryClientProvider>);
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
 rpc.mockImplementation(async name=>({data:name==="itudoo_ai_stock_batch_receipts"?[]:name==="itudoo_ai_delete_market_draft"?{status:"deleted"}:{status:"draft",list_id:"draft",date:day,lines:[{name:"Água",quantity:2}],criterion:{kind:"recent_sales_cover"}}}));
 setup({id:"draft-command",message:"Prepara a Lista de Feira de hoje",locale:"pt"});
 const button=await screen.findByRole("button",{name:"Apagar rascunho"});
 const writes=rpc.mock.calls.filter(([x])=>x!=="itudoo_ai_stock_batch_receipts");
 expect(writes).toEqual([["itudoo_ai_create_market_draft",{p_business_id:"synthetic",p_request_id:"draft-command",p_date:day,p_auto:true,p_supplier_name:null,p_items:[]}]]);
 fireEvent.click(button);await screen.findByText(/Rascunho apagado/);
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
