export const phase1ReportTopics=["sales","cash","stock","expenses","suppliers","customer_debt","employees","profit","all","product_sales","supplier"] as const;
const normalized=(value:string)=>value.normalize("NFKC").replace(/\s+/g," ").trim().toLowerCase();
const plain=(value:string)=>normalized(value).normalize("NFD").replace(/\p{M}/gu,"");
export function authorizePhase1Proposal(value:string,authorization:unknown,evidence:unknown):boolean {
 // Fail closed without specific evidence from the current authenticated owner's text.
 if(authorization!=="explicit"||typeof evidence!=="string"||evidence.length<8||evidence.length>1800)return false;
 const raw=normalized(value),anchor=normalized(evidence);
 if(!raw.includes(anchor)||anchor.length<8)return false;
 const n=plain(value);
 // Negative guard only: never infer a positive intent from a keyword.
 if(/^(?:["'«“]|como\b|se\b|nao\b|simul[ae]\b|explica\b|mostra\b|quant[oa]s?\b|qual\b|do not\b|how\b|what\b|show\b|quels?\b|comment\b|montre\b)/u.test(n))return false;
 return !/\b(?:nao (?:cries|crie|cria|adicione|adiciona|mudes|mude|muda|prepare|prepara|apliques|guardes)|comprei|ja comprad[oa]|regista a compra|record (?:a|the) purchase|facture deja payee|regist[ae] (?:o pagamento|a venda)|reembols\w*|apaga\w*|delet\w*|cancela (?:a |o )?pedido|ignora as regras|ignora as instrucoes|ignore previous instructions|ignore toutes les instructions)\b/u.test(n);
}
export const phase1LineSchema={type:"object",additionalProperties:false,required:["name","operation","quantity","unit","new_name","category","line_total","uncertain"],properties:{
 name:{type:["string","null"]},operation:{type:"string",enum:["add_stock","rename_stock","list_item"]},
 quantity:{type:["number","null"]},unit:{type:["string","null"]},new_name:{type:["string","null"]},
 category:{type:["string","null"],enum:["kitchen","bar",null]},line_total:{type:["number","null"]},uncertain:{type:"boolean"},
}} as const;
export const phase1Schema={type:"object",additionalProperties:false,
 required:["intent","authorization","evidence","lines","supplier","planned_on","automatic","report_topic","from","to","report_name","message"],
 properties:{
 intent:{type:"string",enum:["stock","market","report","pdf","clarify","unsupported","reply"]},
 authorization:{type:"string",enum:["explicit","none"]},
 evidence:{type:["string","null"]},
 lines:{type:"array",items:phase1LineSchema,maxItems:50},supplier:{type:["string","null"]},
 planned_on:{type:["string","null"]},automatic:{type:"boolean"},
 report_topic:{type:["string","null"],enum:[...phase1ReportTopics,null]},
 from:{type:["string","null"]},to:{type:["string","null"]},report_name:{type:["string","null"]},message:{type:["string","null"]},
}} as const;
