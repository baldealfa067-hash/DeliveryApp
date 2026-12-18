type Category="kitchen"|"bar";
export type MarketEdit={name:string;operation:"add"|"set"|"subtract"|"remove";quantity:number|null;unit:string|null;category:Category|null};
export type MarketLine={category?:string;name?:string;product_name?:string;productName?:string;quantity?:number|null;unit?:string;line_total?:number|null;uncertain?:boolean};
export const marketLineName=(line:MarketLine)=>line.product_name??line.productName??line.name??"";
const normal=(s:string)=>s.normalize("NFD").replace(/\p{M}/gu,"").trim().toLowerCase().replace(/\s+/g," ");
const aliases:Record<string,string>={aguas:"agua",ovos:"ovo",cebolas:"cebola",tomates:"tomate",limoes:"limao",garrafas:"garrafa",copos:"copo"};
const canonical=(s:string)=>{const key=normal(s);return Object.prototype.hasOwnProperty.call(aliases,key)?aliases[key]:key;};
const unitUnits=new Set(["un","unidade","unidades","unit","units","unite","unites"]);
const section=(x:MarketLine):Category=>x.category==="bar"?"bar":"kitchen";
const error=(value:"draftCategory"|"draftNotInList"|"draftQuantity"|"draftCost"|"draftWouldEmpty"|"missingQty"|"incomplete")=>({error:value} as const);
// Project changes only in local state. The authenticated RPC rechecks the
// canonical products, units, dates and exact original saved snapshot on confirm.
export function projectMarketEdits(source:MarketLine[],edits:MarketEdit[]){
 const lines=source.filter(x=>marketLineName(x).trim()).map(x=>({...x}));
 let focus:string|null=null;
 for(const edit of edits){
  if(!edit.name?.trim()||!["add","set","subtract","remove"].includes(edit.operation))return error("incomplete");
  const inSection=(x:MarketLine)=>!edit.category||section(x)===edit.category;
  let indices=lines.flatMap((x,i)=>inSection(x)&&normal(marketLineName(x))===normal(edit.name)?[i]:[]);
  if(!indices.length)indices=lines.flatMap((x,i)=>inSection(x)&&canonical(marketLineName(x))===canonical(edit.name)?[i]:[]);
  if(indices.length>1)return error("draftCategory");
  const i=indices[0],row=lines[i];
  if(!row&&["remove","subtract"].includes(edit.operation))return error("draftNotInList");
  if(edit.operation==="remove"){lines.splice(i,1);focus=null;continue;}
  const amount=edit.quantity;
  if(typeof amount!=="number"||!Number.isFinite(amount)||amount<0.001)return error("draftQuantity");
  if(row?.unit&&edit.unit&&normal(row.unit)!==normal(edit.unit)&&!(unitUnits.has(normal(row.unit))&&unitUnits.has(normal(edit.unit))))return error("missingQty");
  const current=row?.quantity??0;
  if(row&&row.quantity==null&&edit.operation==="subtract")return error("draftQuantity");
  const raw=edit.operation==="set"?amount:edit.operation==="add"?current+amount:current-amount;
  const quantity=Math.round(raw*1000)/1000;
  if(quantity<0||quantity>999999)return error("draftQuantity");
  if(row&&row.line_total!=null&&quantity>0&&quantity!==current)return error("draftCost");
  if(quantity===0){lines.splice(i,1);focus=null;continue;}
  const name=row?marketLineName(row):edit.name.trim();
  const next={name,quantity,category:row?section(row):edit.category??"kitchen",unit:row?.unit||edit.unit||undefined,line_total:row?.line_total??null,uncertain:false};
  if(row)lines[i]=next;else lines.push(next);
  focus=name;
 }
 if(!lines.length)return error("draftWouldEmpty");
 if(lines.length>50)return error("incomplete");
 return {lines,focus} as const;
}
