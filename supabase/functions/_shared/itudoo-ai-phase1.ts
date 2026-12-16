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
 return !/\b(?:nao (?:quero comprar|preciso comprar|vamos comprar|compres|compre|comprar|facas uma lista|faca uma lista|cries|crie|cria|adicione|adiciona|mudes|mude|muda|prepare|prepara|apliques|guardes)|comprei|ja comprad[oa]|regista a compra|record (?:a|the) purchase|facture deja payee|regist[ae] (?:o pagamento|a venda)|reembols\w*|apaga\w*|delet\w*|cancela (?:a |o )?pedido|ignora as regras|ignora as instrucoes|ignore previous instructions|ignore toutes les instructions)\b/u.test(n);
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


export const phase1ShoppingInstructions = [
 "SHOPPING: A Lista de Feira, lista de compras, liste de courses or shopping list is a draft only. It never purchases, pays, orders from suppliers, or touches stock.",
 "Recognize ordinary requests for planned purchases, even without the word lista. A direct affirmative future need or intention with items (quero comprar, preciso comprar, je veux acheter, I need to buy) means market draft ONLY, not a completed purchase. Use authorization explicit and copy the ENTIRE unmodified current user message into evidence if short, including typos and missing accents. Do not require the user to say rascunho. An actual order to a supplier, a payment, or the recording of a purchase that already happened is unsupported.",
 'Example: "crie uma lista de compra" => intent market, authorization explicit, evidence exactly "crie uma lista de compra", lines [], automatic true. With items, automatic false; include every item.',
 'Example: "eu quero comprar 2 aguas" => intent market, authorization explicit, evidence exactly "eu quero comprar 2 aguas", automatic false, one line with operation list_item, name "Água", quantity 2, unit null (catalogue unit when not given), uncertain false. Ordinary plurals and missing accents may be corrected in the product name only. Never guess a brand or a specific variant.',
 'Example: "comprei 2 águas, regista a compra" => unsupported. "Eu não quero comprar 2 águas" => no authorization. "Faça o pedido ao fornecedor de 2 águas" => unsupported.',
 "For every intent, when you understand a supported request and have enough information, return the matching structured intent immediately, not a reply that promises to act. Never claim any action was taken. When the meaning is unclear, return clarify and message=null so the interface says it did not understand. Ask a question only for one concrete missing detail in an otherwise understood request; do not ask a generic question. For example, ‘Qual é o nome do fornecedor?’ only when you know the user wants a specific supplier and the name is missing.",
 "If there is a concrete missing detail, preserve any supplied items and ask for only that detail, not a generic question. If the user did not give a price, supplier, or unit, use null rather than blocking a draft that can use the catalogue unit.",
].join("\n");
