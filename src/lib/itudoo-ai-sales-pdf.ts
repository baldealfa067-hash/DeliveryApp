import type {AiLanguage} from "@/lib/itudoo-ai-pilot-locale";

const terms={
 pt:{title:"Relatório de vendas",ready:"O teu relatório de vendas está pronto.",download:"Descarregar PDF",example:"Gera um PDF com todas as minhas vendas",empty:"Não há vendas registadas neste período.",failure:"Não consegui preparar o PDF. Tenta novamente.",period:"Período",month:"Mês",orders:"Pedidos",total:"Vendas registadas (FCFA)",all:"Todo o histórico registado",basis:"Resumo por mês · Dia do restaurante às 08h (Bissau). Não equivale a dinheiro em caixa.",demo:"AMOSTRA · DADOS FICTÍCIOS",dateError:"Para o PDF, pede todas as vendas, hoje, este mês, mês passado ou indica as datas em AAAA-MM-DD.",auto:"Idioma automático"},
 fr:{title:"Rapport des ventes",ready:"Ton rapport des ventes est prêt.",download:"Télécharger le PDF",example:"Génère un PDF de toutes mes ventes",empty:"Aucune vente enregistrée sur cette période.",failure:"Impossible de préparer le PDF. Réessaie.",period:"Période",month:"Mois",orders:"Commandes",total:"Ventes enregistrées (FCFA)",all:"Tout l’historique enregistré",basis:"Récapitulatif mensuel · Journée du restaurant à 8 h (Bissau). Ne correspond pas à l’encaisse.",demo:"EXEMPLE · DONNÉES FICTIVES",dateError:"Pour le PDF, demande toutes les ventes, aujourd’hui, ce mois-ci, le mois dernier ou indique les dates au format AAAA-MM-JJ.",auto:"Langue automatique"},
 en:{title:"Sales report",ready:"Your sales report is ready.",download:"Download PDF",example:"Create a PDF of all my sales",empty:"No sales recorded in this period.",failure:"Couldn’t prepare the PDF. Try again.",period:"Period",month:"Month",orders:"Orders",total:"Recorded sales (FCFA)",all:"All recorded history",basis:"Monthly summary · Restaurant day starts at 8 a.m. (Bissau). Not cash received.",demo:"SAMPLE · FICTIONAL DATA",dateError:"For the PDF, ask for all sales, today, this month, last month, or provide dates in YYYY-MM-DD format.",auto:"Automatic language"}
} as const;
export const pdfTerms=(locale:AiLanguage)=>terms[locale];
const fold=(text:string)=>text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[’']/g," ");
const vocabulary={
 pt:/\b(?:vendas?|minhas?|meus?|todas?|faca|facas|faturacao|relatorio|envia|envie|manda|ficheiro|compr[aeo]|comprei|quanto|hoje|do|das|quais|quero|estoque|fornecedor|manha|salario|sugere|lista|nao|confirmar|ja|pagamos)\b/g,
 fr:/\b(?:ventes?|rapport|mes|toutes?|aujourd|hier|telecharger|envoie|fichier|genere|cree|fais|donne|quel(?:le|s|les)?|combien|ai|achete|achat|fournisseur|facture|epuise|envoyer|mon|pour|depuis|dernier|derniere|est|des|les)\b/g,
 en:/\b(?:my|sales?|all|today|yesterday|create|send|give|show|download|report|file|how|much|what|purchased|bought|supplier|unpaid|these|this|last|the|cash|orders|want|could|please)\b/g,
};
export function inferAiLanguage(text:string,fallback:AiLanguage):AiLanguage{
 const msg=fold(text);
 const rates=(Object.keys(vocabulary) as AiLanguage[]).map(lang=>({lang,score:(msg.match(vocabulary[lang])??[]).length}));
 rates.sort((a,b)=>b.score-a.score);
 return rates[0].score>rates[1].score?rates[0].lang:fallback;
}
export type PdfWindow={from:string|null;to:string|null};
export function salesPdfWindow(text:string,day:string):PdfWindow|"clarify"|null{
 const m=fold(text);
 if(!/\b(?:pdf|ficheiro|fichier|file|documento?|rapport|report|relatorio)\b/.test(m)|| !/\b(?:sales|vendas?|ventes?)\b/.test(m))return null;
 const iso=(n:number)=>new Date(n).toISOString().slice(0,10);
 const today=/\b(?:hoje|today|aujourd)\b/.test(m);
 const yesterday=/\b(?:ontem|yesterday|hier)\b/.test(m);
 const previous=iso(Date.parse(day)-86400000);
 const dates=m.match(/\b\d{4}-\d{2}-\d{2}\b/g);
 if(dates){
  if(dates.length>2||dates.some(d=>Number.isNaN(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d||d>day))return "clarify";
  if(dates.length===1&&/\b(?:desde|from|depuis|de|do)\s+\d{4}-\d{2}-\d{2}\s+(?:ate|to|jusqu a)\s+(?:hoje|today|aujourd)\b/.test(m))
    return {from:dates[0],to:day};
  if(today||yesterday)return "clarify";
  if(dates.length===1&&/\b(?:ate|jusqu a|before|avant)\s+\d{4}-\d{2}-\d{2}\b/.test(m))return "clarify";
  if(dates.length===1&&/\b(?:desde|since|depuis)\s+\d{4}-\d{2}-\d{2}\b/.test(m))return {from:dates[0],to:day};
  const [from,to=from]=dates;return from<=to?{from,to}:"clarify";
 }
 const toToday=/\b(?:desde\s+(?:o\s+)?(?:dia\s+)?|(?:do|de)\s+(?:dia\s+)?|from\s+the\s+|du\s+)(\d{1,2})(?:st|nd|rd|th)?(?:\s+deste mes)?\s+(?:ate|a|to|jusqu a)\s+(?:hoje|today|aujourd)\b/.exec(m);
 if(toToday){
  const from=day.slice(0,7)+"-"+toToday[1].padStart(2,"0");
  return Number(toToday[1])>=1&&from<=day?{from,to:day}:"clarify";
 }
 if(/\b(?:de|desde|from|depuis|d)\s+(?:ontem|yesterday|hier)(?:\s+(?:ate|a|to|jusqu a)\s+(?:hoje|today|aujourd))?\b/.test(m)){
  const linksToday=/\b(?:ate|a|to|jusqu a)\s+(?:hoje|today|aujourd)\b/.test(m);
  if(today&&!linksToday||!today&&/\b(?:ate|to|jusqu)\b|\d/.test(m))return "clarify";
  if(!today&&!/\b(?:desde|depuis|from)\s+(?:ontem|yesterday|hier)\b/.test(m))return {from:previous,to:previous};
  return {from:previous,to:day};
 }
 if(/\b(?:desde|between|entre|ate|from|jusqu|depuis)\b|\d/.test(m))return "clarify";
 const [y,mo]=day.split("-").map(Number);
 if(/\b(?:mes passado|last month|mois dernier)\b/.test(m))return {from:iso(Date.UTC(y,mo-2,1)),to:iso(Date.UTC(y,mo-1,0))};
 if(/\b(?:este mes|this month|ce mois)\b/.test(m))return {from:day.slice(0,7)+"-01",to:day};
 if(/\b(?:semana|week|semaine|month|mois|ano|year|annee|ultim[oa]s?|last|periodo|periode|period)\b|\b(?:de|do|ultimo|proximo|neste) mes\b/.test(m))return "clarify";
 if(today&&yesterday)return "clarify";
 if(today)return {from:day,to:day};
 if(yesterday)return {from:previous,to:previous};
 return {from:null,to:null};
}
type SalesRow={month:string;amount:number;orders:number};
export type SalesExport={rows:SalesRow[];first_day:string|null;last_day:string|null;from:string|null;to:string|null};
export async function salesPdf(report:SalesExport,locale:AiLanguage,demo:boolean){
 if(!Array.isArray(report.rows)||report.rows.some(r=>!/^\d{4}-\d{2}$/.test(r.month)||!Number.isFinite(r.amount)||!Number.isFinite(r.orders)))throw new Error("invalid report");
 const {jsPDF}=await import("jspdf");
 const p=pdfTerms(locale);const doc=new jsPDF();const number=new Intl.NumberFormat(locale,{maximumFractionDigits:2,useGrouping:false});
 doc.setProperties({title:p.title,creator:"iTudoo"});
 const coverage=report.from&&report.to?report.from+" / "+report.to:
   report.first_day&&report.last_day?report.first_day+" / "+report.last_day:p.all;
 let y=0;
 const top=()=>{
   doc.setFillColor(255,237,217);doc.rect(0,0,210,40,"F");
   doc.setFont("helvetica","bold");doc.setTextColor(98,46,9);doc.setFontSize(10);doc.text(demo?p.demo:"iTudoo AI",16,13);
   doc.setTextColor(32,27,23);doc.setFontSize(23);doc.text(p.title,16,29);
   doc.setFont("helvetica","normal");doc.setFontSize(11);doc.text(p.period+": "+coverage,16,50);
   doc.setFontSize(9);doc.text(doc.splitTextToSize(p.basis,174),16,59);
   doc.setFont("helvetica","bold");doc.setFontSize(11);
   doc.text(p.month,16,78);doc.text(p.orders,114,78,{align:"right"});doc.text(p.total,194,78,{align:"right"});
   doc.setDrawColor(194,151,115);doc.line(16,82,194,82);doc.setFont("helvetica","normal");y=91;
 };
 top();
 if(!report.rows.length)doc.text(p.empty,16,y);
 for(const r of report.rows){
  if(y>263){doc.addPage();top()}
  doc.text(r.month,16,y);doc.text(number.format(r.orders),114,y,{align:"right"});doc.text(number.format(r.amount),194,y,{align:"right"});y+=8;
 }
 if(y>263){doc.addPage();top()}
 y+=5;doc.setFont("helvetica","bold");doc.text("Total",16,y);
 doc.text(number.format(report.rows.reduce((sum,r)=>sum+r.orders,0)),114,y,{align:"right"});
 doc.text(number.format(report.rows.reduce((sum,r)=>sum+r.amount,0)),194,y,{align:"right"});
 for(let i=1;i<=doc.getNumberOfPages();i++){doc.setPage(i);doc.setFontSize(9);doc.text(i+" / "+doc.getNumberOfPages(),194,282,{align:"right"})}
 return doc.output("blob");
}
