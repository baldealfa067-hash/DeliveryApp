import type { AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

const shiftCopy = {
  pt: ["Turnos da tua conta", "Não encontrei um turno correspondente na tua conta.", "aberto", "fechado", "Dinheiro recebido", "Orange Money recebido", "indisponível", "A mostrar os primeiros cinco turnos.", "Não consegui consultar os turnos agora."],
  fr: ["Services de votre compte", "Aucun service correspondant trouvé sur votre compte.", "ouvert", "clos", "Espèces reçues", "Orange Money reçu", "indisponible", "Cinq premiers services affichés.", "Impossible de consulter les services pour le moment."],
  en: ["Shifts on your account", "No matching shift was found on your account.", "open", "closed", "Cash received", "Orange Money received", "unavailable", "Showing the first five shifts.", "I couldn’t look up the shifts right now."],
} as const;
export function cashShiftText(locale:AiLanguage, value:unknown) {
  const copy=shiftCopy[locale];
  const report=value as {ok?:boolean;scope?:string;shifts?:unknown[];truncated?:boolean}|null;
  if(report?.ok!==true||report.scope!=="signed_in_cashier"||!Array.isArray(report.shifts))return copy[8];
  const date=new Intl.DateTimeFormat(locale,{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Bissau"});
  const money=new Intl.NumberFormat(locale,{maximumFractionDigits:2});
  const amount=(n:unknown)=>typeof n==="number"&&Number.isFinite(n)?money.format(n)+" CFA":copy[6];
  const rows=report.shifts.slice(0,5).flatMap(raw=>{
    if(!raw||typeof raw!=="object")return [];
    const row=raw as Record<string,unknown>, at=typeof row.opened_at==="string"?Date.parse(row.opened_at):NaN;
    if(!Number.isFinite(at)||row.closed_at===undefined)return [];
    return [`${date.format(at)} (${row.closed_at===null?copy[2]:copy[3]}). ${copy[4]}: ${amount(row.cash)}. ${copy[5]}: ${amount(row.orange_money)}.`];
  });
  return rows.length?[copy[0]+":",...rows,...(report.truncated?[copy[7]]:[])].join("\n"):report.shifts.length?copy[8]:copy[1];
}
