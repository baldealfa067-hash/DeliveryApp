import type { AiLanguage } from "./itudoo-ai-pilot-locale";

export type AiTextTurn={question:string;answer:string;locale:AiLanguage};
const maxAge=4*60*60*1000;
const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const sensitive=/\b(?:s[eé]cret\w*|senhas?|passwords?|pwd|api[ _-]*keys?|bearer|token|jwt|telefone|t[eé]l[eé]phone|phone(?: number)?|email|e-mail|morada|adresse|address|cart[aã]o|credit card|iban|sk-[\w-]{6,})\b|(?:\d[+ .()/-]*){7,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|[\w-]{48,}|https?:\/\/|(?:data|blob):|(?:FCFA|XOF|CFA)\b/i;
export function aiThreadSessionKey(ownerId:string|undefined,businessId:string){
 return ownerId&&id.test(ownerId)&&id.test(businessId)?`itudoo-ai-text-v1:${ownerId}:${businessId}`:null;
}
export function safeThreadTurn(value:unknown):AiTextTurn|null{
 if(!value||typeof value!=="object")return null;
 const {question,answer,locale}=value as Partial<AiTextTurn>;
 if(typeof question!=="string"||typeof answer!=="string"||typeof locale!=="string"||!["pt","fr","en"].includes(locale))return null;
 if(!question.trim()||!answer.trim()||sensitive.test(question)||sensitive.test(answer))return null;
 return {question:question.trim().slice(0,360),answer:answer.trim().slice(0,460),locale};
}
export function readAiThreadSession(key:string|null,now=Date.now()):AiTextTurn[]{
 if(!key)return [];
 try{
  const body=sessionStorage.getItem(key);
  if(!body)return [];
  const parsed=JSON.parse(body);
  if(typeof parsed.at!=="number"||parsed.at>now||now-parsed.at>maxAge||!Array.isArray(parsed.turns)){
   sessionStorage.removeItem(key);return [];
  }
  return parsed.turns.slice(-6).flatMap((row:unknown)=>{const turn=safeThreadTurn(row);return turn?[turn]:[];});
 }catch{return [];}
}
export function saveAiThreadTurn(key:string|null,value:AiTextTurn,now=Date.now()){
 if(!key)return;
 const turn=safeThreadTurn(value);
 if(!turn)return;
 try{sessionStorage.setItem(key,JSON.stringify({at:now,turns:[...readAiThreadSession(key,now),turn].slice(-6)}));}catch{/* Storage is unavailable. In-memory chat still works. */}
}
export function clearAiThreadSession(key:string|null){
 if(!key)return;
 try{sessionStorage.removeItem(key);}catch{/* Nothing to clear. */}
}

export type AiThreadReply={status:"ok"|"stale"|"excluded"|"invalid";generation?:string;turns?:AiTextTurn[]};
export function aiThreadReply(value:unknown):AiThreadReply|null{
 if(!value||typeof value!=="object")return null;
 const {status,generation,turns}=value as AiThreadReply;
 if(!["ok","stale","excluded","invalid"].includes(status))return null;
 return {status,...(typeof generation==="string"&&id.test(generation)?{generation}:{}),
  ...(Array.isArray(turns)?{turns:turns.slice(-6).flatMap(row=>{const turn=safeThreadTurn(row);return turn?[turn]:[];})}:{})};
}
