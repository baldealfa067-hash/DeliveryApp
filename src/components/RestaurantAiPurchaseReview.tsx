import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fileData } from "@/components/RestaurantAiLedger";
import { RecordedReceiptPhoto } from "@/components/RestaurantAiReceiptPhoto";
import { useCatalog, useSuppliers } from "@/components/RestaurantOperations";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { todayInBissau } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";
import { aiText, type AiLanguage } from "@/lib/itudoo-ai-pilot-locale";
import { checkedPurchase, initialPurchaseReview, type PurchaseReview, type PurchaseReviewRow, type PurchaseNewProduct } from "@/lib/itudoo-ai-purchase-review";
import type { Draft } from "../../supabase/functions/_shared/itudoo-ai-ledger-draft";

const words={
 pt:{title:"Rever compra concluída",help:"Nada é registado antes de confirmares. Uma compra paga regista o pagamento já efetuado; não envia dinheiro.",empty:"Por preencher",select:"Selecionar",product:"Produto",received:"Quantidade na unidade de stock",weight:"Peso comprado (kg)",lineTotal:"Subtotal (FCFA)",receiptTotal:"Total do documento (FCFA)",totalRequired:"Indica o total do comprovativo antes de confirmar.",mismatch:"O total do documento não coincide com a soma.",saved:"Compra registada",retry:"Não consegui confirmar o resultado. Repete a mesma confirmação; não será criado um segundo registo.",button:"Confirmar compra",cancel:"Descartar prévia",load:"Não consegui carregar produtos ou fornecedores.",sourceUnit:"Unidade no documento",addLine:"Adicionar produto",removeLine:"Remover linha",debt:"Dívida a registar",paid:"Pagamento já efetuado",newProduct:"Criar produto nesta compra",name:"Nome do novo produto",unit:"Unidade",kind:"Tipo de produto",ingredient:"Ingrediente",resale:"Revenda",consumable:"Consumível",track:"Controlar stock",newError:"Completa nome, unidade e tipo. Se já existe no catálogo, seleciona o produto existente."},
 fr:{title:"Vérifier l’achat effectué",help:"Rien n’est enregistré avant ta confirmation. Un achat payé enregistre le paiement déjà effectué, sans envoyer d’argent.",empty:"À compléter",select:"Sélectionner",product:"Produit",received:"Quantité dans l’unité de stock",weight:"Poids acheté (kg)",lineTotal:"Sous-total (FCFA)",receiptTotal:"Total du document (FCFA)",totalRequired:"Indique le total du justificatif avant de confirmer.",mismatch:"Le total du document ne correspond pas à la somme.",saved:"Achat enregistré",retry:"Résultat non confirmé. Réessaie la même confirmation, sans risque de double enregistrement.",button:"Confirmer l’achat",cancel:"Écarter l’aperçu",load:"Impossible de charger les produits ou fournisseurs.",sourceUnit:"Unité du document",addLine:"Ajouter un produit",removeLine:"Retirer la ligne",debt:"Dette à enregistrer",paid:"Paiement déjà effectué",newProduct:"Créer un produit avec cet achat",name:"Nom du nouveau produit",unit:"Unité",kind:"Type de produit",ingredient:"Ingrédient",resale:"Revente",consumable:"Consommable",track:"Suivre le stock",newError:"Indique le nom, l’unité et le type. Si le produit existe déjà, sélectionne-le."},
 en:{title:"Review a completed purchase",help:"Nothing is recorded before you confirm. A paid purchase records a payment already made; it does not send money.",empty:"Needs input",select:"Select",product:"Product",received:"Quantity in stock unit",weight:"Purchased weight (kg)",lineTotal:"Line total (FCFA)",receiptTotal:"Document total (FCFA)",totalRequired:"Enter the receipt total before confirming.",mismatch:"The document total does not equal the line totals.",saved:"Purchase recorded",retry:"The result could not be confirmed. Retry the same confirmation; it will not create a second purchase.",button:"Confirm purchase",cancel:"Discard preview",load:"Products or suppliers could not be loaded.",sourceUnit:"Unit on document",addLine:"Add product",removeLine:"Remove line",debt:"Supplier debt to record",paid:"Already paid",newProduct:"Create product with this purchase",name:"New product name",unit:"Unit",kind:"Product type",ingredient:"Ingredient",resale:"Resale",consumable:"Consumable",track:"Track inventory",newError:"Complete the name, unit and type. If the product already exists, select it from the catalog."},
} as const;
const invalidates=["restaurant-purchases","restaurant-ai-receipt-photos","restaurant-products","restaurant-inventory","restaurant-stock","restaurant-movements","menu-items","menu-para-manual","business","restaurant-monthly-spending","restaurant-recipe","restaurant-operations-finance","restaurant-station-finance","restaurant-supplier-payments"];

export function RestaurantAiPurchaseReview({businessId,draft,language,photo}:{businessId:string;draft:Draft;language:AiLanguage;photo?:File|null}) {
 const products=useCatalog(businessId),suppliers=useSuppliers(businessId);
 const a=words[language],l=(x:Parameters<typeof aiText>[1])=>aiText(language,x);
 if(products.isError||suppliers.isError)return <p role="alert">{a.load}</p>;
 if(!products.isSuccess||!suppliers.isSuccess)return <p role="status">{l("processing")}</p>;
 return <PurchaseForm businessId={businessId} draft={draft} language={language} photo={photo} products={products.data} suppliers={suppliers.data}/>;
}

type Props={businessId:string;draft:Draft;language:AiLanguage;photo?:File|null;products:NonNullable<ReturnType<typeof useCatalog>["data"]>;suppliers:NonNullable<ReturnType<typeof useSuppliers>["data"]>};
function PurchaseForm({businessId,draft,language,photo,products,suppliers}:Props){
 const q=useQueryClient(),a=words[language],l=(x:Parameters<typeof aiText>[1])=>aiText(language,x);
 const [review,setReview]=useState(()=>initialPurchaseReview(draft,products,suppliers));
 const [status,setStatus]=useState<"review"|"saving"|"uncertain"|"saved"|"discarded">("review");
 const acknowledged=useRef(false);
 const command=useRef<Database["public"]["Functions"]["record_restaurant_purchase"]["Args"]>();
 const committedTotal=useRef(0);
 const newProducts=useRef<PurchaseNewProduct[]>([]);
 const attachedCommand=useRef<Database["public"]["Functions"]["itudoo_ai_record_receipt"]["Args"]>();
 const checks=checkedPurchase(review,products,suppliers,todayInBissau(),!!photo);
 const locked=status!=="review";
 const apply=async()=>{
   if(acknowledged.current||(!command.current&&"error" in checks)||(status!=="review"&&status!=="uncertain"))return;
   acknowledged.current=true;setStatus("saving");
   if(!command.current&&"lines" in checks){
     committedTotal.current=checks.total;
     newProducts.current=checks.newProducts;
     command.current={p_id:crypto.randomUUID(),p_business_id:businessId,p_supplier_id:review.supplier,p_date:review.date,p_lines:checks.lines,
       ...(review.method!=="unpaid"&&review.method?{p_method:review.method}:{})};
   }
   try{
     if(!command.current)throw new Error("purchase_missing");
     if(photo||newProducts.current.length){
       const x=command.current;
       if(!attachedCommand.current)attachedCommand.current={p_business_id:x.p_business_id,p_request_id:x.p_id,p_kind:"purchase",
         p_date:x.p_date,p_method:x.p_method??"unpaid",p_amount:committedTotal.current,p_supplier_id:x.p_supplier_id,p_lines:x.p_lines,
         ...(photo?{p_photo:await fileData(photo)}:{}),...(newProducts.current.length?{p_new_products:newProducts.current}:{})};
       const response=await supabase.rpc("itudoo_ai_record_receipt",attachedCommand.current);
       if(response.error||response.data?.status!=="saved"||response.data.id!==x.p_id||response.data.has_photo!==!!photo)throw new Error("purchase_unconfirmed");
     }else{
       const response=await supabase.rpc("record_restaurant_purchase",command.current);
       if(response.error)throw response.error;
     }
     setStatus("saved");
     for(const key of invalidates)void q.invalidateQueries({queryKey:[key,businessId]});
   }catch{setStatus("uncertain");}finally{acknowledged.current=false;}
 };
 const update=(idx:number,x:Partial<PurchaseReviewRow>)=>setReview(v=>({...v,rows:v.rows.map((r,i)=>i===idx?{...r,...x}:r)}));
 if(status==="saved")return <div role="status">{a.saved} · {formatCFA(committedTotal.current)} · {command.current?.p_id}
  {photo&&command.current&&<RecordedReceiptPhoto businessId={businessId} id={command.current.p_id} language={language}/>}
 </div>;
 if(status==="discarded")return null;
 return <form aria-label={a.title} className="grid gap-3 rounded-xl border border-orange-200 p-3" onSubmit={e=>{e.preventDefault();void apply();}}>
  <h3 className="font-semibold">{a.title}</h3><p>{a.help}</p>
  {photo&&<p>{l("photo")}: {photo.name}</p>}
  <fieldset disabled={locked} className="grid gap-3">
   <label>{l("date")}<Input required type="date" max={todayInBissau()} value={review.date} onChange={e=>setReview(v=>({...v,date:e.target.value}))}/></label>
   <label>{l("supplier")} <select required value={review.supplier} onChange={e=>setReview(v=>({...v,supplier:e.target.value}))}>
    <option value="">{a.select}{draft.supplier?" · "+draft.supplier:""}</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
   </select></label>
   <label>{l("payment")} <select required value={review.method} onChange={e=>setReview(v=>({...v,method:e.target.value as PurchaseReview["method"]}))}>
    <option value="">{a.select}</option><option value="cash">{l("cash")}</option><option value="orange_money">{l("orange_money")}</option><option value="unpaid">{l("unpaid")}</option>
   </select></label>
   {review.rows.map((line,i)=>{
    const product=products.find(x=>x.id===line.sku);
    return <fieldset key={i} className="grid gap-2 rounded border p-2">
     <legend>{line.sourceName||a.empty}</legend>
     <label>{a.product} <select required value={line.newProduct?"__new__":line.sku} onChange={e=>update(i,e.target.value==="__new__"?{
       sku:"",quantity:"",weight:"",newProduct:{id:crypto.randomUUID(),name:line.sourceName,unit:"",kind:"",track_inventory:true},
     }:{sku:e.target.value,newProduct:undefined,quantity:"",weight:""})}>
       <option value="">{a.select}</option>{products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.unit}</option>)}<option value="__new__">{a.newProduct}</option></select></label>
     {line.newProduct&&<fieldset className="grid gap-2">
       <label>{a.name}<Input required maxLength={120} value={line.newProduct.name} onChange={e=>update(i,{newProduct:{...line.newProduct!,name:e.target.value}})}/></label>
       <label>{a.unit}<Input required maxLength={30} value={line.newProduct.unit} onChange={e=>update(i,{newProduct:{...line.newProduct!,unit:e.target.value,},quantity:""})}/></label>
       <label>{a.kind} <select required value={line.newProduct.kind} onChange={e=>update(i,{newProduct:{...line.newProduct!,kind:e.target.value as PurchaseNewProduct["kind"]}})}>
         <option value="">{a.select}</option><option value="ingredient">{a.ingredient}</option><option value="resale">{a.resale}</option><option value="consumable">{a.consumable}</option>
       </select></label>
       <label><input type="checkbox" checked={line.newProduct.track_inventory} onChange={e=>update(i,{newProduct:{...line.newProduct!,track_inventory:e.target.checked}})}/> {a.track}</label>
     </fieldset>}
     {line.unit&&<span>{a.sourceUnit}: {line.unit}</span>}
     <label>{a.received}{product?" · "+product.unit:line.newProduct?.unit?" · "+line.newProduct.unit:""}<Input required type="number" min={product?.purchase_by_weight?"1":".001"} max="999999" step={product?.purchase_by_weight?"1":".001"} value={line.quantity} onChange={e=>update(i,{quantity:e.target.value})}/></label>
     {product?.purchase_by_weight&&<label>{a.weight}<Input required type="number" min=".001" max="999999" step=".001" value={line.weight} onChange={e=>update(i,{weight:e.target.value})}/></label>}
     {review.rows.length>1&&<Button type="button" size="sm" variant="ghost" onClick={()=>setReview(v=>({...v,rows:v.rows.filter((_,index)=>index!==i)}))}>{a.removeLine} {i+1}</Button>}
     <label>{a.lineTotal}<Input required type="number" min="0" max="99999999" step="1" value={line.total} onChange={e=>update(i,{total:e.target.value})}/></label>
    </fieldset>;
   })}
   {review.rows.length<30&&<Button type="button" size="sm" variant="ghost" onClick={()=>setReview(v=>({...v,rows:[...v.rows,{sku:"",sourceName:"",unit:"",quantity:"",weight:"",total:""}]}))}>{a.addLine}</Button>}
   <label>{a.receiptTotal}<Input required={!!photo} type="number" min="1" step="1" value={review.amount} onChange={e=>setReview(v=>({...v,amount:e.target.value}))}/></label>
  </fieldset>
  {"error" in checks&&checks.error==="document_total"&&<p role="status">{a.totalRequired}</p>}
  {"error" in checks&&checks.error==="new_product"&&<p role="status">{a.newError}</p>}
  {"error" in checks&&checks.error==="total"&&<p role="alert">{a.mismatch}</p>}
  {"total" in checks&&<strong>{l("total")}: {formatCFA(checks.total)} · {review.method==="unpaid"?a.debt:a.paid}</strong>}
  {status==="uncertain"&&<p role="alert">{a.retry}</p>}
  <Button type="submit" disabled={(!command.current&&"error" in checks)||status==="saving"}>{status==="saving"?l("processing"):a.button}</Button>
  {status==="review"&&<Button type="button" variant="ghost" onClick={()=>setStatus("discarded")}>{a.cancel}</Button>}
 </form>;
}
