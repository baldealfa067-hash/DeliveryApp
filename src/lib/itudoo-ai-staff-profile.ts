import { safeStaffModelRequest } from "../../supabase/functions/_shared/itudoo-ai-staff-profile-intent";

export type StaffProfileProposal = {
  name:string|null;
  startDate:string|null;
  monthlySalary:number|null;
  firstMonthSalary:number|null;
  categoryName:string|null;
};
export type StaffProfileDraft = {
  name:string; startDate:string; monthlySalary:string; firstMonthSalary:string; categoryId:string;
};
export type StaffCategory={id:string;name:string};
export type StaffProfileCommand={
  p_business_id:string; p_request_id:string; p_name:string; p_started_on:string;
  p_monthly_salary:number; p_first_month_salary:number; p_confirmed:true; p_category_id?:string;
};
const normalize=(s:string)=>s.normalize("NFC").trim().replace(/\s+/gu," ");
const normalizeCategory=(s:string)=>normalize(s).normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
const money=(raw:string,min:number)=>/^\d{1,13}$/.test(raw)&&Number.isSafeInteger(Number(raw))&&Number(raw)>=min&&Number(raw)<=9999999999999;
const date=(value:string)=>/^\d{4}-\d\d-\d\d$/.test(value)&&value>="1900-01-01"&&value<="9998-12-31"&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

export function initialStaffProfile(proposal:StaffProfileProposal,categories:StaffCategory[]):StaffProfileDraft{
 const wanted=normalizeCategory(proposal.categoryName??"");
 const matches=wanted?categories.filter(row=>normalizeCategory(row.name)===wanted):[];
 return {name:proposal.name??"",startDate:proposal.startDate??"",
   monthlySalary:proposal.monthlySalary?.toString()??"",firstMonthSalary:proposal.firstMonthSalary?.toString()??"",
   categoryId:matches.length===1?matches[0].id:wanted?"unresolved":""};
}
export function checkedStaffProfile(draft:StaffProfileDraft,categories:StaffCategory[]){
 const name=normalize(draft.name);
 if(!name||name.length>120||!/[\p{L}]/u.test(name)||/[\p{Cc}@]/u.test(name))return {error:"name"} as const;
 if(!date(draft.startDate))return {error:"date"} as const;
 if(!money(draft.monthlySalary,1)||!money(draft.firstMonthSalary,0))return {error:"salary"} as const;
 if(draft.categoryId&&!categories.some(c=>c.id===draft.categoryId))return {error:"category"} as const;
 return {fields:{p_name:name,p_started_on:draft.startDate,p_monthly_salary:Number(draft.monthlySalary),
   p_first_month_salary:Number(draft.firstMonthSalary),...(draft.categoryId?{p_category_id:draft.categoryId}:{})}} as const;
}

const plain=(text:string)=>text.normalize("NFD").replace(/\p{M}/gu,"").trim().toLowerCase().replace(/\s+/gu," ");
const excluded=/\b(?:login|pin|senha|password|mot de passe|acesso|access|acces|permission[s]?|permissoes|convidar|convida|invite|inviter|conta de utilizador|compte utilisateur|user account|transfer|transferencia|virement|pagamento|payment|paiement|nao|never|ignore)\b/u;
const personText=/^[\p{L}\p{M}][\p{L}\p{M} '\u2019.-]{0,119}$/u;
const topic=/\b(?:perfil salarial|ficha salarial|funcionario (?:na folha salarial|so na folha salarial)|profil de paie|fiche de paie|payroll profile)\b/u;

/** Dedicated private route: don't forward a financial staff profile prompt to a general model or history. */
export function typedStaffProfileRequest(current:string):{intent:"staff_profile_review";requestHead:string;proposal:StaffProfileProposal}|{intent:"private_staff_clarification"}|null{
 const message=plain(current);
 if(!topic.test(message))return null;
 const clarify={intent:"private_staff_clarification"} as const;
 if(current.length>650||excluded.test(message)||/[?\r\n<>`]/u.test(current))return clarify;
 const [rawHead,...parts]=current.trim().replace(/[.!]$/u,"").split(";");
 let head=rawHead.trim(), proposedName:string|null=null;
 const nameTail=/^(.+?)\s+(?:para|pour|for)\s+(.+)$/iu.exec(head);
 if(nameTail&&safeStaffModelRequest(nameTail[1])){
   if(!personText.test(nameTail[2].trim()))return clarify;
   head=nameTail[1];proposedName=normalize(nameTail[2]);
 }
 const requestHead=safeStaffModelRequest(head);
 if(!requestHead)return clarify;
 const proposal:StaffProfileProposal={name:proposedName,startDate:null,monthlySalary:null,firstMonthSalary:null,categoryName:null};
 const used=new Set<string>(proposedName?["name"]:[]);
 const labels:Record<string,keyof StaffProfileProposal>={
   nome:"name",name:"name",nom:"name","data de inicio":"startDate","date de debut":"startDate","start date":"startDate",
   "salario mensal":"monthlySalary","salaire mensuel":"monthlySalary","monthly salary":"monthlySalary",
   "salario do primeiro mes":"firstMonthSalary","salaire du premier mois":"firstMonthSalary","first-month salary":"firstMonthSalary",
   categoria:"categoryName",categorie:"categoryName",category:"categoryName",
 };
 for(const part of parts){
   const field=/^\s*([^:]+):\s*(.+?)\s*$/u.exec(part);
   if(!field)return clarify;
   const key=labels[plain(field[1])];
   if(!key||used.has(key))return clarify;
   used.add(key);const value=normalize(field[2]);
   if(key==="startDate"){if(!date(value))return clarify;proposal[key]=value;continue;}
   if(key==="monthlySalary"||key==="firstMonthSalary"){
     const amount=/^([0-9]{1,13})(?:\s+(?:fcfa|cfa|xof))?$/iu.exec(value);
     if(!amount||!money(amount[1],key==="monthlySalary"?1:0))return clarify;
     proposal[key]=Number(amount[1]);continue;
   }
   if(!personText.test(value))return clarify;
   proposal[key]=value;
 }
 return {intent:"staff_profile_review",requestHead,proposal};
}
