// Strictly bounded current-command head. A whitelist prevents raw names, salaries,
 // credentials, photos or historical instructions reaching the classifier.
const normalizeHead=(text:string)=>text.normalize("NFD").replace(/\p{M}/gu,"").trim().toLowerCase().replace(/\s+/gu," ");
const direct=new RegExp("^(?:(?:por favor,? )?(?:cria|crie|criar|adiciona|adicionar|regista|registe|registar|cadastra) (?:um |uma |o |a )?(?:(?:novo |nova )?(?:perfil|ficha) salarial|funcionario (?:na folha salarial|so na folha salarial))|(?:s.il te plait,? )?(?:cree|creer|ajoute|ajouter) (?:un |une )?(?:nouveau )?(?:profil|fiche) de paie|(?:please )?(?:create|add) (?:a )?(?:new )?payroll profile)$","u");
export function safeStaffModelRequest(input:unknown):string|null{
 if(typeof input!=="string"||input.length>100||/[\r\n]/u.test(input))return null;
 const head=normalizeHead(input);
 return direct.test(head)?head:null;
}
export const staffProfileIntentInstructions=[
 "Choose the single review appropriate to the CURRENT de-identified command. Only staff_profile_review opens an editable payroll-only profile draft.",
 "A payroll profile is not an authentication account, a role, team invitation, PIN, or salary payment. No write is allowed through the model.",
 "A direct request to create a payroll profile is staff_profile_review. Return clarify for any ambiguous or unsupported command.",
].join(" ");
export const staffProfileIntentSchema={type:"object",additionalProperties:false,required:["intent"],
 properties:{intent:{type:"string",enum:["staff_profile_review","clarify"]}}} as const;
