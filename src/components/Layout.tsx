import { Navigate, Outlet } from "react-router-dom";
import { Link } from "react-router-dom";
import { BottomNav } from "./BottomNav";
import { NotificationBell } from "./NotificationBell";
import { LanguageSelector } from "./LanguageSelector";
import logo from "@/assets/itudoo-logo-preto.png";

import { useAuth } from "@/hooks/useAuth";
import { restaurantStaffPhone } from "@/lib/restaurantStaffAuth";

export const Layout = () => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (restaurantStaffPhone(user?.email ?? "")) return <Navigate to="/painel-loja" replace />;
  return (
  <div className="min-h-screen bg-background pb-20">
    <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur-md">
      <div className="max-w-lg mx-auto px-4 h-14 flex items-center justify-between">
        <Link to="/inicio" className="inline-flex items-center gap-2">
          <img src={logo} alt="iTudoo" className="h-8 w-auto" />
        </Link>
        <div className="flex items-center gap-1">
          <LanguageSelector />
          <NotificationBell />
        </div>
      </div>
    </header>
    <Outlet />
    <BottomNav />
  </div>
  );
};
