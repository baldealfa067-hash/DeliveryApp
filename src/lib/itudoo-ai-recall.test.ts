import { describe, expect, it } from "vitest";
import { recallDay, recallReply } from "./itudoo-ai-recall";

const now=new Date("2027-01-01T00:05:00Z");
describe("historical recall",()=>{
 it.each([
  ["Do que falámos anteontem?","2026-12-30"],
  ["O que tínhamos conversado ontem?","2026-12-31"],
  ["Mostra-me a conversa de 2026-12-20","2026-12-20"],
  ["De quoi avons-nous parlé avant-hier ?","2026-12-30"],
  ["What did we talk about yesterday?","2026-12-31"],
 ])("reads civil date for %s",(question,day)=>expect(recallDay(question,now)).toBe(day));
 it.each(["Quanto vendemos ontem?","Regista a compra de anteontem","Do que falámos ontem? Regista a compra.","Do que falámos 2026-02-30?"])("does not route %s",question=>expect(recallDay(question,now)).toBeNull());
 it("distinguishes missing archive, empty date and a failed read",()=>{
  expect(recallReply({enabled:false},"pt","2026-12-17")).toMatch(/Ativa o Histórico/);
  expect(recallReply({enabled:true,items:[]},"pt","2026-12-17")).toMatch(/Não encontrei/);
  expect(recallReply(null,"pt","2026-12-17")).toMatch(/Não consegui/);
 });
 it("renders past content as labelled quotations, not an action status",()=>{
  expect(recallReply({enabled:true,items:[{question:"Põe dois sumos",answer:"Preparámos a lista."}]},"pt","2026-12-17"))
    .toContain("Tu: Põe dois sumos\niTudoo AI: Preparámos a lista.");
 });
});
