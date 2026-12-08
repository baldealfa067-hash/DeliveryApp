import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { RestaurantAiReport } from "@/components/RestaurantAiReport";

export function RestaurantAiAssistant({ businessId }: { businessId: string }) {
  const { t } = useTranslation();

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          type="button"
          className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-30 h-auto min-h-12 gap-3 rounded-full py-2 pl-3 pr-5 shadow-lg print:hidden sm:right-6"
        >
          <span className="grid size-8 place-items-center rounded-full bg-white/20">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          <span className="text-left leading-tight">
            <span className="block font-semibold">{t("itudooAi.title")}</span>
            <span className="block text-xs">{t("itudooAi.personalAssistant")}</span>
          </span>
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full overflow-y-auto p-4 sm:max-w-xl sm:p-6" aria-describedby={undefined}>
        <SheetHeader className="mb-4 pr-8 text-left">
          <SheetTitle>{t("itudooAi.title")} · {t("itudooAi.personalAssistant")}</SheetTitle>
        </SheetHeader>
        <RestaurantAiReport businessId={businessId} embedded />
      </SheetContent>
    </Sheet>
  );
}
