import { useState } from "react";
import { BarChart3, Box, Home, Sparkles, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { RestaurantAiReport } from "@/components/RestaurantAiReport";
import { useRestaurantAiPilot } from "@/components/RestaurantAiLedger";
import { aiText, toAiLanguage, type AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

type Tab = "menu-pos"|"vendas"|"stock"|"fornecedores";
export function RestaurantAiAssistant({ businessId,businessName,onNavigate }: {
  businessId:string; businessName?:string;onNavigate?:(tab:Tab)=>void;
}) {
  const { t,i18n } = useTranslation();
  const [open,setOpen]=useState(false);
  const [language,setLanguage]=useState<AiLanguage>(()=>toAiLanguage(i18n.resolvedLanguage??i18n.language));
  const {data:pilot}=useRestaurantAiPilot(businessId);
  const nav = [
    ["menu-pos","home",Home],["vendas","sales",BarChart3],["stock","stock",Box],["fornecedores","suppliers",Users],
  ] as const;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type="button" className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-30 h-auto min-h-12 gap-3 rounded-full py-2 pl-3 pr-5 shadow-lg print:hidden sm:right-6">
          <span className="grid size-8 place-items-center rounded-full bg-white/20">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          <span className="text-left leading-tight">
            <span className="block font-semibold">{t("itudooAi.title")}</span>
            <span className="block text-xs">{pilot ? businessName : t("itudooAi.personalAssistant")}</span>
          </span>
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className={pilot?
        "w-full overflow-y-auto bg-[#fff9f2] p-3 text-stone-950 sm:max-w-[96vw] lg:max-w-[1440px] lg:p-6":
        "w-full overflow-y-auto p-4 sm:max-w-xl sm:p-6"} aria-describedby={undefined}>
        <div className={pilot && onNavigate?"lg:grid lg:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] lg:gap-5":""}>
          {pilot && onNavigate && <nav className="hidden space-y-1 border-r border-orange-100 pr-4 lg:block">
            <p className="mb-4 break-words font-semibold">{businessName}</p>
            {nav.map(([id,label,Icon])=><Button key={id} type="button" variant="ghost" className="w-full justify-start gap-2 px-2"
              onClick={()=>{setOpen(false);onNavigate(id)}}><Icon className="size-4 shrink-0" aria-hidden="true"/>{aiText(language,label)}</Button>)}
            <span aria-current="page" className="flex h-10 items-center gap-2 rounded-lg bg-orange-100 px-2 font-semibold"><Sparkles className="size-4" aria-hidden="true"/>iTudoo AI</span>
          </nav>}
          <div className="min-w-0">
            <SheetHeader className="mb-4 pr-8 text-left">
              {pilot ? <SheetTitle className="flex flex-wrap items-center gap-3">
                <span className="rounded-lg bg-[#ff7a00] p-2 text-stone-950"><Sparkles className="size-5" aria-hidden="true"/></span>
                <span>iTudoo AI{businessName && <small className="block font-normal text-stone-600 lg:hidden">{businessName}</small>}</span>
              </SheetTitle> : <SheetTitle>{t("itudooAi.title")} · {t("itudooAi.personalAssistant")}</SheetTitle>}
            </SheetHeader>
            <RestaurantAiReport key={businessId} businessId={businessId} embedded language={language} onLanguageChange={setLanguage} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
