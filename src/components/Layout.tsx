import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { Phone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BottomNav } from "./BottomNav";
import { NotificationBell } from "./NotificationBell";
import { LanguageSelector } from "./LanguageSelector";
import { TableOrderResume } from "./TableOrderResume";
import logo from "@/assets/itudoo-logo-preto.png";
import { useAuth } from "@/hooks/useAuth";
import { restaurantStaffPhone } from "@/lib/restaurantStaffAuth";
import { cn } from "@/lib/utils";

export const Layout = () => {
  const { user, loading } = useAuth();
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const isCatalog = pathname === "/inicio" || pathname === "/explorar";
  if (loading) return null;
  if (restaurantStaffPhone(user?.email ?? "")) return <Navigate to="/painel-loja" replace />;

  return (
    <div className="min-h-screen bg-background pb-20">
      <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur-md">
        <div className={cn("mx-auto flex h-14 items-center justify-between px-4", isCatalog ? "max-w-6xl sm:px-6" : "max-w-lg")}>
          <Link to="/inicio" className="inline-flex items-center gap-2">
            <img src={logo} alt="iTudoo" className="h-8 w-auto" />
          </Link>
          <div className="flex items-center gap-1">
            {isCatalog && <TableOrderResume compact />}
            <LanguageSelector />
            <NotificationBell />
            <Link to="/contacto" aria-label={t("bottomNav.contact")} title={t("bottomNav.contact")}
              className="grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
              <Phone className="h-5 w-5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>
      <Outlet />
      <BottomNav />
    </div>
  );
};
