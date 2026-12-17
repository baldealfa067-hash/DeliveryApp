type MenuProposal={itemName:string;change:"price";price:number}|{itemName:string;change:"name";name:string};
const clean=(x:unknown)=>typeof x==="string"&&x.trim().length>=1&&x.trim().length<=120&&!/[\p{Cc}\p{Cf}]/u.test(x)?x.trim():null;
export function menuProposal(value:unknown,currentRequest:string):MenuProposal|null {
 if(!Array.isArray(value)||value.length!==1)return null;
 const x=value[0];
 if(!x||typeof x!=="object"||x.uncertain!==false)return null;
 const itemName=clean(x.name),normalized=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim();
 const request=normalized(currentRequest);
 if(!itemName||!request.includes(normalized(itemName))||/[?]/u.test(request)||
  /\b(?:n[aã]o|jamais|never|not|don['’]t|pas|hypoth[eé]tical|simula[rç]?|imagine)\b/u.test(request))return null;
 if(x.operation==="change_menu_name"){
  const name=clean(x.new_name);
  return name&&normalized(name)!==normalized(itemName)&&request.includes(normalized(name))?{itemName,change:"name",name}:null;
 }
 if(x.operation!=="change_menu_price"||typeof x.line_total!=="number"||!Number.isSafeInteger(x.line_total)||x.line_total<1||x.line_total>999999999)return null;
 // The requested destination amount must be in the current request, never a model guess or last-turn amount.
 const destination=request.match(/(?:\b(?:para|to)\b|\b[àa](?=\s+\d))\s+(\d[\d .\u00a0\u202f]*)(?=\s|$|[!.,])/u);
 if(destination)return Number(destination[1].trim().replace(/[ .\s]/gu,""))===x.line_total?{itemName,change:"price",price:x.line_total}:null;
 const withoutName=request.replace(normalized(itemName),"");
 const amounts=[...withoutName.matchAll(/(?<![\d.,-])(?:\d{1,3}(?:[ .\u00a0\u202f]\d{3})+|\d+)(?!\d|[.,]\d)/gu)]
   .map(m=>Number(m[0].replace(/[ .\s]/gu,"")));
 return amounts.length===1&&amounts[0]===x.line_total?{itemName,change:"price",price:x.line_total}:null;
}
