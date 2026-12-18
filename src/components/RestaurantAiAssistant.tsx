import { useRef, useState } from "react";
import { BarChart3, Box, Home, Sparkles, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { RestaurantAiReport, type AiDrawerConversation } from "@/components/RestaurantAiReport";
import { useRestaurantAiPilot } from "@/components/RestaurantAiLedger";
import { aiText, toAiLanguage, type AiLanguage } from "@/lib/itudoo-ai-pilot-locale";

type Tab = "menu-pos"|"vendas"|"stock"|"fornecedores";
export function RestaurantAiAssistant({ businessId,businessName,ownerId,onNavigate }: {
  businessId:string; businessName?:string;ownerId?:string;onNavigate?:(tab:Tab)=>void;
}) {
  const { t,i18n } = useTranslation();
  // Keep the current conversation while the drawer closes. Only eligible plain text
  // also survives same-tab refresh, scoped to this confirmed owner and restaurant.
  const drawerConversation=useRef<AiDrawerConversation>({businessId,entries:[],turns:[]});
  const [open,setOpen]=useState(false);
  const [language,setLanguage]=useState<AiLanguage>(()=>toAiLanguage(i18n.resolvedLanguage??i18n.language));
  const {data:pilot}=useRestaurantAiPilot(businessId);
  if(!pilot)return null;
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
        "w-full border-0 bg-white p-0 text-stone-950 sm:max-w-[96vw] lg:max-w-[1440px]":
        "w-full overflow-y-auto p-4 sm:max-w-xl sm:p-6"} aria-describedby={undefined}>
        <div className={pilot?"flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-white":""}>
          <div className={pilot ? "flex shrink-0 items-center justify-between gap-3 border-b border-stone-200 px-4 py-3 pr-12 sm:px-6 sm:pr-14" : "min-w-0"}>
            <SheetHeader className="min-w-0 text-left">
              {pilot ? <SheetTitle className="flex min-w-0 items-center gap-3">
                <span className="shrink-0 rounded-xl bg-[#ff7a00] p-2 text-stone-950"><Sparkles className="size-5" aria-hidden="true"/></span>
                <span>iTudoo AI {businessName && <small className="block text-xs font-normal text-stone-600">{businessName}</small>}</span>
              </SheetTitle> : <SheetTitle>{t("itudooAi.title")} · {t("itudooAi.personalAssistant")}</SheetTitle>}
            </SheetHeader>
            {pilot && onNavigate && <nav aria-label={businessName} className="hidden flex-wrap justify-end gap-1 lg:flex">
              {nav.map(([id,label,Icon])=><Button key={id} type="button" size="sm" variant="ghost" className="gap-2 px-2"
                onClick={()=>{setOpen(false);onNavigate(id)}}><Icon className="size-4 shrink-0" aria-hidden="true"/>{aiText(language,label)}</Button>)}
            </nav>}
          </div>
          <div className={pilot?"min-h-0 min-w-0 flex-1 overflow-hidden":"min-w-0"}>
            <RestaurantAiReport key={businessId} businessId={businessId} businessName={businessName} embedded drawerConversation={drawerConversation} threadOwnerId={ownerId} language={language} onLanguageChange={setLanguage} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
