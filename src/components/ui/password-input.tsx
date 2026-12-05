import { forwardRef, useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Input } from "./input";

export const PasswordInput = forwardRef<HTMLInputElement, Omit<ComponentProps<"input">, "type">>(
  ({ className, disabled, inputMode, id, ...props }, ref) => {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(false);
    const label = t(visible ? "auth.hideSecret" : "auth.showSecret", {
      context: inputMode === "numeric" ? "pin" : undefined,
    });
    const Icon = visible ? EyeOff : Eye;

    return (
      <div className="relative">
        <Input {...props} id={id} ref={ref} type={visible ? "text" : "password"} inputMode={inputMode}
          disabled={disabled} className={cn("pr-12", className)} />
        <button type="button" aria-label={label} aria-controls={id} title={label} disabled={disabled}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
          onClick={() => setVisible((current) => !current)}>
          <Icon aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";
