import { AI_BUSINESS_ID } from "../../supabase/functions/_shared/itudoo-ai-scope";
import { RestaurantMarketLists } from "@/components/RestaurantMarketLists";
import { RestaurantAiAssistant } from "@/components/RestaurantAiAssistant";
import { RestaurantPrintContext } from "@/components/RestaurantPrintContext";
import { RestaurantPayroll } from "@/components/RestaurantPayroll";
import { RestaurantOrderAlerts } from "@/components/RestaurantOrderAlerts";
import { RestaurantCredit } from "@/components/RestaurantCredit";
import { RestaurantExpenses, RestaurantFinance, RestaurantInventory, RestaurantPurchases, RestaurantSuppliers } from "@/components/RestaurantOperations";
import { RestaurantRecipes } from "@/components/RestaurantRecipes";
import { RestaurantPreparationBoard, RestaurantPreparationSettings } from "@/components/RestaurantPreparation";
import { RestaurantProducts } from "@/components/RestaurantProducts";
import { RestaurantTables } from "@/components/RestaurantTables";
import { RestaurantOfferHistory } from "@/components/RestaurantOfferHistory";
import { RestaurantCashierQueue } from "@/components/RestaurantCashierQueue";
import { RestaurantPosSales } from "@/components/RestaurantPosSales";
import { useRestaurantBusinessDay } from "@/hooks/useRestaurantBusinessDay";
import { RestaurantSalesDay } from "@/components/RestaurantSalesDay";
import { RestaurantCashier } from "@/components/RestaurantCashier";
import { useRestaurantPreparationSettings } from "@/hooks/useRestaurantPreparationSettings";
import { useRestaurantTeamAccess } from "@/hooks/useRestaurantTeamAccess";
import { restaurantStaffPhone } from "@/lib/restaurantStaffAuth";
import { RestaurantTeam } from "@/components/RestaurantTeam";
import { useEffect, useRef, useState } from "react";
import { BUCKET_PRIVADO, caminhoPrivado } from "@/lib/armazenamentoPrivado";
import { Link, useNavigate } from "react-router-dom";
import {
  Loader2,
  Settings,
  Eye,
  MessageCircle,
  Phone,
  MessageSquareText,
  Store,
  Utensils,
  Users,
  Package,
  Grid2X2,
  ShoppingCart,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  DollarSign,
  BookOpen,
  ChefHat,
  Wine,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useProviderStatsQuery } from "@/hooks/useProviderStats";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PanelHeader } from "@/components/PanelHeader";
import { useBusinessCategories } from "@/hooks/useProviders";
import { translateCategoryName } from "@/lib/categoryI18n";
import OrderManagement from "@/components/OrderManagement";
import { useBusinessSalesStats, useBusinessDailySales } from "@/hooks/useBusinessSales";
import { useBusinessCommission, useCommissionPayments, useCreateCommissionPayment, usePlatformSettings } from "@/hooks/useCommission";
import { formatCFA } from "@/lib/format";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { TrendingUp, Upload, Copy, Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import BusinessCurrentAccount from "@/components/BusinessCurrentAccount";
import { RestaurantPosQueue } from "@/components/RestaurantPosQueue";
import { ManualOrderDialog } from "@/components/ManualOrderDialog";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { BusinessCashSettlements } from "@/components/BusinessCashSettlements";

type DashboardProfile = {
  id: string;
  user_id: string;
  name: string;
  category: string;
  photo_url: string | null;
  phone: string | null;
  verification_status: string;
  lat: number | null;
  lng: number | null;
};

const BusinessDashboard = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user, isBusiness, isAdmin, rolesLoaded, loading, signOut } = useAuth();
  const qc = useQueryClient();
  const staff = useRestaurantTeamAccess(rolesLoaded ? user?.id : undefined);
  const [profile, setProfile] = useState<DashboardProfile | null>(null);
  const owner = !!profile && profile.user_id === user?.id;
  const staffPermissions = profile && staff.data?.business_id === profile.id ? staff.data.permissions : [];
  const ordersAccess = owner || staffPermissions.includes("orders");
  const financeAccess = owner || staffPermissions.includes("finance");
  const commissionAccess = owner || staffPermissions.includes("commission");
  const kitchenAccess = !owner && staffPermissions.includes("kitchen");
  const barAccess = !owner && staffPermissions.includes("bar");
  const preparation = useRestaurantPreparationSettings(profile?.id, ordersAccess || kitchenAccess || barAccess);
  const showKitchen = !!preparation.data?.kitchen && kitchenAccess;
  const showBar = !!preparation.data?.bar && barAccess;
  const showPreparationStatus = !!(preparation.data?.kitchen || preparation.data?.bar);
  const sections = [
    { label: "operation", tabs: [
      ["menu-pos", Utensils, "restaurantPos.menu", ordersAccess && !financeAccess],
      ["pedidos", ShoppingCart, "businessDashboard.ordersManagement", ordersAccess],
      ["cozinha", ChefHat, "restaurantPreparation.kitchen", showKitchen],
      ["bar", Wine, "restaurantPreparation.bar", showBar],
      ["mesas", Grid2X2, "restaurantTables.title", owner],
      ["caixa", DollarSign, "cashier.tab", ordersAccess],
      ["credito", DollarSign, "restaurantOps.credit", ordersAccess],
    ] },
    { label: "business", tabs: [
      ["produtos", Package, "restaurantProducts.title", owner],
      ["receitas", BookOpen, "restaurantRecipes.title", owner],
      ["compras", ShoppingCart, "restaurantOps.purchases", owner],
      ["feira", ShoppingCart, "marketList.title", owner],
      ["fornecedores", Users, "restaurantOps.suppliers", owner],
      ["stock", Package, "restaurantOps.inventory", owner],
      ["despesas", DollarSign, "restaurantOps.expenses", owner],
      ["financeiro", TrendingUp, "restaurantOps.finance", owner],
      ["vendas", TrendingUp, "businessDashboard.salesTab", financeAccess],
      ["conta", DollarSign, "businessDashboard.accountTab", financeAccess],
      ["comissoes", DollarSign, "restaurantTeam.commission", commissionAccess],
    ] },
    { label: "system", tabs: [
      ["equipa", Users, "restaurantTeam.title", owner],
      ["funcionarios", Users, "payroll.title", owner],
      ["perfil", Store, "businessDashboard.profileTab", owner],
    ] },
  ] as const;
  const allowedTabs = sections.flatMap(({ tabs }) => [...tabs]).filter(([, , , allowed]) => allowed);
  const [selectedTab, setSelectedTab] = useState(() => restaurantStaffPhone(user?.email ?? "") ? "caixa" : "menu-pos");
  const [newOrder, setNewOrder] = useState<{ id: string; payNow: boolean } | null>(null);
  const [fetching, setFetching] = useState(true);
  const [resetOpen, setResetOpen] = useState(false);
  const [resettingOperation, setResettingOperation] = useState(false);
  const { data: profileCounts } = useQuery({
    queryKey: ["restaurant-profile-counts", profile?.id],
    enabled: owner,
    refetchInterval: 15000,
    queryFn: async () => {
      const id = profile!.id;
      const [orders, reviews] = await Promise.all([
        supabase.rpc("get_restaurant_operation_order_count", { p_business_id: id }),
        supabase.from("reviews").select("id", { count: "exact", head: true }).eq("provider_id", id),
      ]);
      if (orders.error) throw orders.error;
      if (reviews.error) throw reviews.error;
      return { orders: orders.data ?? 0, reviews: reviews.count ?? 0 };
    },
  });
  const { data: stats = { profile_views: 0, whatsapp_clicks: 0, call_clicks: 0 } } = useProviderStatsQuery(profile?.id ?? null);
  const { data: bizCats = [] } = useBusinessCategories();
  const { data: salesStats } = useBusinessSalesStats(financeAccess ? profile?.id ?? null : null);
  const businessDay = useRestaurantBusinessDay();
  const { data: dailySales = [] } = useBusinessDailySales(financeAccess ? profile?.id ?? null : null);
  const { data: commission } = useBusinessCommission(commissionAccess ? profile?.id ?? null : null);
  const { data: commissionPayments = [] } = useCommissionPayments(commissionAccess ? profile?.id ?? null : null);
  const createCommissionPayment = useCreateCommissionPayment();
  const { data: platformSettings } = usePlatformSettings();
  const [commProofUrl, setCommProofUrl] = useState<string | null>(null);
  const [commProofUploading, setCommProofUploading] = useState(false);
  const [commProofPreview, setCommProofPreview] = useState<string | null>(null);
  const [commAmount, setCommAmount] = useState("");
  const commProofRef = useRef<HTMLInputElement>(null);
  const [commCopied, setCommCopied] = useState(false);

  const platformMerchantCode = platformSettings?.platform_merchant_code ?? "";
  const platformPaymentNumber = platformSettings?.platform_payment_number ?? "";

  const handleCommProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    if (file.size > 5 * 1024 * 1024) return toast.error(t("common.imageTooLarge"));
    setCommProofUploading(true);
    // Bucket PRIVADO: só o restaurante que o enviou e o admin o vêem. Guarda-se o
    // nome do objecto; a miniatura é local.
    const path = caminhoPrivado(user.id, file.name.split(".").pop() ?? "jpg");
    const { error } = await supabase.storage.from(BUCKET_PRIVADO.comprovativosComissao).upload(path, file, { contentType: file.type });
    if (error) { setCommProofUploading(false); return toast.error(error.message); }
    setCommProofUrl(path);
    setCommProofPreview((antiga) => {
      if (antiga) URL.revokeObjectURL(antiga);
      return URL.createObjectURL(file);
    });
    setCommProofUploading(false);
  };

  const submitCommissionPayment = async () => {
    if (!profile?.id || !commProofUrl) return;
    const amount = parseFloat(commAmount);
    if (isNaN(amount) || amount <= 0) return toast.error(t("commission.enterAmount"));
    try {
      await createCommissionPayment.mutateAsync({ businessId: profile.id, amount, proofUrl: commProofUrl });
      toast.success(t("commission.paymentSent"));
      setCommAmount("");
      setCommProofUrl(null);
      if (commProofRef.current) commProofRef.current.value = "";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const resetOperation = async () => {
    if (!owner || !profile || resettingOperation) return;
    const id = profile.id;
    setResettingOperation(true);
    try {
      const { error } = await supabase.rpc("reset_restaurant_operation", { p_business_id: id });
      if (error) {
        toast.error(error.code === "PT409" ? t("restaurantSetup.resetActive") : t("restaurantSetup.resetError"));
        return;
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["restaurant-profile-counts", id] }),
        qc.invalidateQueries({ queryKey: ["business-orders", id] }),
        qc.invalidateQueries({ queryKey: ["business-sales-stats", id] }),
        qc.invalidateQueries({ queryKey: ["business-daily-sales", id] }),
        qc.invalidateQueries({ queryKey: ["restaurant-pos-sales", id] }),
      ]);
      setResetOpen(false);
      toast.success(t("restaurantSetup.resetDone"));
    } finally {
      setResettingOperation(false);
    }
  };

  useEffect(() => {
    if (loading || !rolesLoaded) return;
    if (!user) return navigate("/login?mode=equipa", { replace: true });
    if (!isBusiness && !isAdmin && staff.isPending) return;
    let active = true;
    setFetching(true);
    (async () => {
      const columns = "id, user_id, name, category, photo_url, verification_status, lat, lng, phone";
      const query = supabase.from("profiles").select(columns).eq("profile_type", "business");
      const own = await query.eq("user_id", user.id).maybeSingle();
      const { data } = own.data || !staff.data ? own : await supabase.from("profiles")
        .select(columns).eq("profile_type", "business").eq("id", staff.data.business_id).maybeSingle();
      if (!active) return;
      setProfile(data as DashboardProfile | null);
      setFetching(false);
    })();
    return () => { active = false; };
  }, [user, isBusiness, isAdmin, rolesLoaded, loading, navigate, staff.isPending, staff.data?.business_id]);

  useEffect(() => {
    if (!profile?.id) return;
    const channel = supabase
      .channel(`business-stats-${profile.id}-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "provider_stats", filter: `provider_id=eq.${profile.id}` },
        () => { qc.invalidateQueries({ queryKey: ["provider-stats", profile.id] }); }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "orders", filter: `business_id=eq.${profile.id}` },
        () => {
          void qc.invalidateQueries({ queryKey: ["restaurant-profile-counts", profile.id] });
          void qc.invalidateQueries({ queryKey: ["business-orders", profile.id] });
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "reviews", filter: `provider_id=eq.${profile.id}` },
        () => { void qc.invalidateQueries({ queryKey: ["restaurant-profile-counts", profile.id] }); }
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [profile?.id, qc]);

  if (loading || !rolesLoaded || fetching) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">{t("businessDashboard.loading")}</div>;
  }

  const initials = (profile?.name ?? "?").slice(0, 2).toUpperCase();

  const verificationBadge = (() => {
    switch (profile?.verification_status) {
      case "aprovado":
        return (
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 gap-1">
            <ShieldCheck className="h-3 w-3 text-success" /> {t("businessDashboard.verified")}
          </Badge>
        );
      case "pendente":
        return (
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 gap-1">
            <ShieldAlert className="h-3 w-3 text-yellow-600" /> {t("businessDashboard.pendingVerification")}
          </Badge>
        );
      case "rejeitado":
        return (
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 gap-1">
            <ShieldX className="h-3 w-3 text-destructive" /> {t("businessDashboard.rejectedVerification")}
          </Badge>
        );
      default:
        return null;
    }
  })();

  const salesMenu = profile && (
    <>
      <h2 className="text-2xl font-semibold">{t("restaurantPos.menu")}</h2>
      <ManualOrderDialog embedded offlineOperatorId={user?.id}
        onCreated={(order) => { setNewOrder(order); setSelectedTab("pedidos"); }}
        businessId={profile.id}
        onConfigurePickup={owner ? () => navigate("/painel-loja/editar#ponto-de-recolha") : undefined}
        pickupConfigured={profile.lat != null && profile.lng != null
          && Math.abs(profile.lat) <= 90 && Math.abs(profile.lng) <= 180}
      />
    </>
  );

  return (
    <div className="min-h-screen bg-background">
      <PanelHeader restaurant showSite={!restaurantStaffPhone(user?.email ?? "")}
        onLogout={() => signOut().then(() => navigate(restaurantStaffPhone(user?.email ?? "") ? "/login?mode=equipa" : "/", { replace: true }))}
        extra={isAdmin && (
          <Link to="/admin"><Button variant="outline" size="sm" className="min-h-11 px-2 sm:px-3">{t("common.admin")}</Button></Link>
        )}
      />

      {owner && profile?.id===AI_BUSINESS_ID && <RestaurantAiAssistant key={profile.id+profile.user_id} businessId={profile.id} businessName={profile.name} ownerId={profile.user_id} onNavigate={setSelectedTab} />}

      <RestaurantPrintContext.Provider value={{ name: profile?.name, phone: profile?.phone, id: profile?.id }}>
      <main className="w-full px-3 pt-3 sm:px-5 2xl:px-8 pb-[calc(5rem+env(safe-area-inset-bottom))]">
        {!profile || !allowedTabs.length ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <Store className="h-8 w-8 text-muted-foreground" />
              <p className="text-muted-foreground">{t(isBusiness || isAdmin ? "businessDashboard.noProfile" : "restaurantTeam.noAccess")}</p>
              {(isBusiness || isAdmin) && <Button onClick={() => navigate("/painel-loja/editar")} className="gap-2 min-h-12 text-base">
                <Settings className="h-5 w-5" /> {t("businessDashboard.createProfile")}
              </Button>}
            </CardContent>
          </Card>
        ) : (
          <Tabs value={allowedTabs.some(([value]) => value === selectedTab) ? selectedTab : allowedTabs[0]?.[0]} onValueChange={setSelectedTab}
            className="grid min-w-0 items-start gap-4 md:grid-cols-[clamp(12.5rem,20vw,16rem)_minmax(0,1fr)] lg:gap-6">
            <div className="min-w-0 space-y-2 rounded-xl border bg-card p-2 md:sticky md:top-4">
              <h1 className="truncate px-2 text-lg font-semibold">{profile.name}</h1>
              {!owner && <p className="truncate px-2 text-sm text-muted-foreground">
                {user?.user_metadata.full_name || restaurantStaffPhone(user?.email ?? "") || user?.email}
              </p>}
              {ordersAccess && <RestaurantOrderAlerts key={profile.id} businessId={profile.id}
                onView={() => setSelectedTab("pedidos")} />}
              {ordersAccess && user && <RestaurantPosQueue key={`${profile.id}:${user.id}`}
                businessId={profile.id} operatorId={user.id} />}
              <TabsList className="grid h-auto w-full gap-2 bg-transparent p-0">
                {sections.map(({ label, tabs }) => {
                  const visible = tabs.filter((entry) => entry[3]);
                  if (visible.length === 0 && !(label === "system" && owner)) return null;
                  return <div key={label} className="min-w-0 space-y-1">
                    <p className="px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t(`restaurantProducts.${label}`)}</p>
                    <div className="flex flex-wrap gap-1 md:flex-col">
                      {visible.map(([value, Icon, name]) => (
                        <TabsTrigger key={value} value={value}
                          className="min-h-9 min-w-0 justify-start gap-2 whitespace-normal px-2 py-2 md:w-full">
                          <Icon className="h-4 w-4 shrink-0" aria-hidden />
                          <span className="break-words text-left text-sm">{t(name)}</span>
                        </TabsTrigger>
                      ))}
                      {owner && label === "business" && <Link className="flex min-h-9 items-center gap-2 rounded-md px-2 text-sm hover:bg-muted" to="/painel-loja/menu">
                        <Utensils className="h-4 w-4" />{t("restaurantProducts.menu")}
                      </Link>}
                      {owner && label === "system" && <Link className="flex min-h-9 items-center gap-2 rounded-md px-2 text-sm hover:bg-muted" to="/painel-loja/editar">
                        <Settings className="h-4 w-4" />{t("restaurantProducts.settings")}
                      </Link>}
                    </div>
                  </div>;
                })}
              </TabsList>
            </div>

            {ordersAccess && !financeAccess && <TabsContent forceMount value="menu-pos"
              className="mt-0 min-w-0 space-y-3 data-[state=inactive]:hidden">
              {salesMenu}
            </TabsContent>}

            {ordersAccess && <TabsContent value="pedidos" className="mt-0 min-w-0 space-y-3">
              <OrderManagement businessId={profile.id} userId={user?.id} canCancel={owner} newOrder={newOrder} showPreparation={showPreparationStatus}
                onNewOrderOpened={() => setNewOrder(null)} onCreditRecorded={() => setSelectedTab("credito")} showSourceFilter
                historyAction={user && <RestaurantPosSales businessId={profile.id} userId={user.id}
                  businessDay={businessDay} day={businessDay} all={financeAccess} printOnly />} />
            </TabsContent>}

            {ordersAccess && user && <TabsContent value="caixa" className="mt-0 space-y-3">
              <Tabs defaultValue="pending">
                <TabsList className="mb-3 flex h-auto w-full flex-wrap">
                  {financeAccess && <TabsTrigger className="flex-1" value="menu-pos">{t("restaurantPos.menu")}</TabsTrigger>}
                  <TabsTrigger className="flex-1" value="pending">{t("cashierQueue.tab")}</TabsTrigger>
                  <TabsTrigger className="flex-1" value="paid">{t("restaurantPos.paidOrders")}</TabsTrigger>
                  <TabsTrigger className="flex-1" value="history">{t("restaurantCompact.sales")}</TabsTrigger>
                  <TabsTrigger className="flex-1" value="daily">{t("restaurantPos.closing")}</TabsTrigger>
                </TabsList>
                {financeAccess && <TabsContent value="menu-pos" className="space-y-3">{salesMenu}</TabsContent>}
                <TabsContent value="pending">
                  <RestaurantCashierQueue businessId={profile.id} businessName={profile.name} userId={user.id} canCancel={owner}
                    onDelivery={() => setSelectedTab("pedidos")} onCreditRecorded={() => setSelectedTab("credito")} />
                </TabsContent>
                <TabsContent value="paid">
                  <RestaurantCashier businessId={profile.id} businessName={profile.name} userId={user.id} view="paid" />
                </TabsContent>
                <TabsContent value="history">
                  <RestaurantPosSales businessId={profile.id} userId={user.id} businessDay={businessDay} all={financeAccess} />
                </TabsContent>
                <TabsContent value="daily">
                  <RestaurantCashier businessId={profile.id} businessName={profile.name} userId={user.id} />
                </TabsContent>
              </Tabs>
            </TabsContent>}

            {financeAccess && <TabsContent value="vendas" className="mt-0 space-y-4">
              {user && <>
                <RestaurantSalesDay businessId={profile.id} userId={user.id} businessDay={businessDay} all />
                <RestaurantPosSales businessId={profile.id} userId={user.id} businessDay={businessDay} all />
              </>}
              {salesStats && (
                <>
                  {/* Semana + mês + ticket médio. No telemóvel, uma coluna com o
                      rótulo à esquerda e o valor à direita: em 3 colunas a 360px
                      cada cartão tem ~80px, e "28 000 CFA" (inseparável) não cabe.
                      A partir de 640px voltam as 3 colunas. */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
                    <CartaoVenda
                      rotulo={t("businessDashboard.last7days")}
                      valor={formatCFA(salesStats.week_total)}
                      detalhe={`${salesStats.week_count} ${t("businessDashboard.orders")}`}
                    />
                    <CartaoVenda
                      rotulo={t("businessDashboard.thisMonth")}
                      valor={formatCFA(salesStats.month_total)}
                      detalhe={`${salesStats.month_count} ${t("businessDashboard.orders")}`}
                    />
                    <CartaoVenda
                      rotulo={t("businessDashboard.avgTicket")}
                      valor={formatCFA(salesStats.avg_ticket)}
                      detalhe={t("businessDashboard.perOrder")}
                    />
                  </div>

                  {/* Chart */}
                  {dailySales.length > 0 && (
                    <Card>
                      <CardContent className="p-4">
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("businessDashboard.salesChart")}</p>
                        <ResponsiveContainer width="100%" height={200}>
                          <BarChart data={dailySales}>
                            <XAxis
                              dataKey="day"
                              tickFormatter={(v) => new Date(v).toLocaleDateString(undefined, { weekday: "short" })}
                              tick={{ fontSize: 11 }}
                            />
                            <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                            <Tooltip
                              formatter={(v: number) => [formatCFA(v), t("businessDashboard.salesTab")]}
                              labelFormatter={(v) => new Date(v).toLocaleDateString()}
                            />
                            <Bar dataKey="total" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </CardContent>
                    </Card>
                  )}
                </>
              )}

            </TabsContent>}

            {commissionAccess && <TabsContent value="comissoes" className="mt-0 space-y-4">
              {commission && (
                <Card className="border-orange-200 dark:border-orange-800">
                  <CardContent className="p-4 space-y-3">
                    <p className="text-xs font-semibold text-orange-700 dark:text-orange-300 uppercase tracking-wide">
                      {t("commission.title")}
                    </p>
                    <div className="grid grid-cols-3 gap-3 text-center">
                      <div>
                        <span className="text-[10px] text-muted-foreground uppercase block">{t("commission.due")}</span>
                        <span className="text-base font-bold sm:text-lg">{formatCFA(commission.commission_due)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground uppercase block">{t("commission.paid")}</span>
                        <span className="text-base font-bold text-success sm:text-lg">{formatCFA(commission.commission_paid)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground uppercase block">{t("commission.balance")}</span>
                        <span className={"text-base font-bold sm:text-lg " + (commission.commission_balance > 0 ? "text-pending" : "text-success")}>
                          {formatCFA(commission.commission_balance)}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {t("commission.rateInfo", { rate: commission.commission_rate, sales: formatCFA(commission.total_sales) })}
                    </p>

                    {/* Pay commission */}
                    {commission.commission_balance > 0 && (platformMerchantCode || platformPaymentNumber) && (
                      <div className="rounded-lg border p-3 space-y-2">
                        <p className="text-xs font-semibold">{t("commission.payCommission")}</p>

                        {platformMerchantCode && (
                          <div className="space-y-1">
                            <a
                              href={`tel:${platformMerchantCode.replace(/#/g, "%23")}`}
                              className="flex items-center justify-center gap-2 w-full rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-bold py-2.5 px-4 transition-colors"
                            >
                              <Phone className="h-4 w-4" />
                              {platformMerchantCode}
                            </a>
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] text-muted-foreground">{t("businessDetail.tapToPayUssd")}</span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="gap-1 text-xs h-5"
                                onClick={() => {
                                  navigator.clipboard.writeText(platformMerchantCode);
                                  setCommCopied(true);
                                  setTimeout(() => setCommCopied(false), 2000);
                                }}
                              >
                                {commCopied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                                {t("businessDetail.copyCode")}
                              </Button>
                            </div>
                          </div>
                        )}

                        {!platformMerchantCode && platformPaymentNumber && (
                          <div className="flex items-center justify-between">
                            <span className="font-bold">{platformPaymentNumber}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="gap-1 text-xs"
                              onClick={() => {
                                navigator.clipboard.writeText(platformPaymentNumber);
                                toast.success(t("businessDetail.numberCopied"));
                              }}
                            >
                              <Copy className="h-3 w-3" /> {t("businessDetail.copyNumber")}
                            </Button>
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <Label className="text-xs">{t("commission.amount")}</Label>
                          <Input
                            type="number"
                            min="1"
                            placeholder={String(commission.commission_balance)}
                            value={commAmount}
                            onChange={(e) => setCommAmount(e.target.value)}
                          />
                        </div>

                        <input ref={commProofRef} type="file" accept="image/*" className="hidden" onChange={handleCommProofUpload} />
                        {commProofUrl ? (
                          <div className="flex items-center gap-2">
                            {commProofPreview && <img src={commProofPreview} alt="" className="h-12 w-12 rounded-md border object-cover" />}
                            <Check className="h-4 w-4 text-success" />
                            <span className="text-sm text-success-foreground font-medium">{t("businessDetail.proofAttached")}</span>
                            <Button variant="ghost" size="sm" className="text-xs ml-auto" onClick={() => {
                              // Ainda solto: o servidor deixa apagar, e não fica lixo privado.
                              if (commProofUrl) void supabase.storage.from(BUCKET_PRIVADO.comprovativosComissao).remove([commProofUrl]);
                              setCommProofUrl(null);
                              setCommProofPreview(null);
                              if (commProofRef.current) commProofRef.current.value = "";
                            }}>
                              {t("businessDetail.changeProof")}
                            </Button>
                          </div>
                        ) : (
                          <Button variant="outline" className="w-full gap-2" onClick={() => commProofRef.current?.click()} disabled={commProofUploading}>
                            {commProofUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                            {t("businessDetail.attachProof")}
                          </Button>
                        )}

                        <Button
                          className="w-full"
                          disabled={!commProofUrl || !commAmount || createCommissionPayment.isPending}
                          onClick={submitCommissionPayment}
                        >
                          {createCommissionPayment.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                          {t("commission.submit")}
                        </Button>
                      </div>
                    )}

                    {/* Recent commission payments */}
                    {commissionPayments.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-muted-foreground">{t("commission.history")}</p>
                        {commissionPayments.slice(0, 5).map((cp) => (
                          <div key={cp.id} className="flex items-center justify-between text-xs border rounded-md p-2">
                            <span>{new Date(cp.created_at).toLocaleDateString()}</span>
                            <span className="font-medium">{formatCFA(cp.amount)}</span>
                            <Badge
                              variant="secondary"
                              className={
                                cp.status === "validado" ? "bg-success-soft text-success-foreground" :
                                cp.status === "rejeitado" ? "bg-problem-soft text-problem-foreground" :
                                "bg-yellow-100 text-yellow-700"
                              }
                            >
                              {t(`commission.status_${cp.status}`, cp.status)}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </TabsContent>}

            {financeAccess && <TabsContent value="conta" className="mt-0 space-y-4">
              {owner && <BusinessCurrentAccount businessId={profile.id} />}
              {/* Fase 2.3 — o dinheiro que os motoristas cobraram aos clientes e
                  ainda não entregaram (§28). Fica na conta corrente e não numa
                  aba nova: é a mesma pergunta que o dono já vem aqui fazer
                  ("quanto tenho a haver, e a quem?"), só muda a contraparte —
                  ali é a plataforma, aqui é a frota. */}
              <BusinessCashSettlements businessId={profile.id} />
            </TabsContent>}

            {showKitchen && <TabsContent value="cozinha" className="mt-0 min-w-0">
              <RestaurantPreparationBoard businessId={profile.id} station="kitchen" />
            </TabsContent>}
            {showBar && <TabsContent value="bar" className="mt-0 min-w-0">
              <RestaurantPreparationBoard businessId={profile.id} station="bar" />
            </TabsContent>}

            {ordersAccess && user && <TabsContent value="credito" className="mt-0 min-w-0">
              <RestaurantCredit businessId={profile.id} userId={user.id} canRecordHistorical={owner} />
            </TabsContent>}
            {owner && <TabsContent value="compras" className="mt-0 min-w-0"><RestaurantPurchases businessId={profile.id} /></TabsContent>}
            {owner && <TabsContent value="feira" className="mt-0 min-w-0">
              <RestaurantMarketLists key={profile.id} businessId={profile.id} businessName={profile.name} />
            </TabsContent>}
            {owner && <TabsContent value="fornecedores" className="mt-0 min-w-0"><RestaurantSuppliers businessId={profile.id} /></TabsContent>}
            {owner && <TabsContent value="stock" className="mt-0 min-w-0"><RestaurantInventory businessId={profile.id} /></TabsContent>}
            {owner && <TabsContent value="financeiro" className="mt-0 min-w-0"><RestaurantFinance businessId={profile.id} /></TabsContent>}
            {owner && <TabsContent value="despesas" className="mt-0 min-w-0"><RestaurantExpenses businessId={profile.id} /></TabsContent>}
            {owner && <TabsContent value="produtos" className="mt-0 min-w-0">
              <RestaurantProducts key={profile.id} businessId={profile.id} />
            </TabsContent>}
            {owner && <TabsContent value="receitas" className="mt-0 min-w-0">
              <RestaurantRecipes key={profile.id} businessId={profile.id} onProducts={() => setSelectedTab("produtos")} />
            </TabsContent>}
            {owner && <TabsContent value="mesas" className="mt-0 min-w-0">
              <RestaurantTables businessId={profile.id} />
            </TabsContent>}


            {owner && <TabsContent value="equipa" className="mt-0 min-w-0 space-y-4">
              <RestaurantPreparationSettings businessId={profile.id} />
              <RestaurantTeam businessId={profile.id} />
            </TabsContent>}

            {owner && <TabsContent value="funcionarios" className="mt-0 min-w-0">
              <RestaurantPayroll businessId={profile.id} businessName={profile.name} />
            </TabsContent>}

            {owner && <TabsContent value="perfil" className="mt-0 space-y-4">
              {/* Profile header */}
              <div className="flex items-center gap-4">
                <Avatar className="h-16 w-16 rounded-xl">
                  {profile.photo_url ? <AvatarImage src={profile.photo_url} className="object-cover" /> : null}
                  <AvatarFallback className="rounded-xl bg-primary/10 text-primary text-lg font-bold">{initials}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <h1 className="text-xl font-bold truncate">{profile.name}</h1>
                  <p className="text-sm text-muted-foreground flex items-center gap-1.5 flex-wrap">
                    {translateCategoryName(profile.category, bizCats as { id: string; name: string; name_en: string | null; name_fr: string | null }[], i18n.language)}
                    {verificationBadge}
                  </p>
                </div>
              </div>

              {/* Configure button */}
              <Button onClick={() => navigate("/painel-loja/editar")} className="w-full gap-2 min-h-12 text-base">
                <Settings className="h-5 w-5" /> {t("businessDashboard.configure")}
              </Button>

              {/* Stats */}
              <Card>
                <CardContent className="p-4">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div className="rounded-lg border p-3 flex flex-col items-center gap-1">
                      <ShoppingCart className="h-5 w-5 text-primary" />
                      <span className="text-2xl font-bold">{profileCounts?.orders ?? "—"}</span>
                      <span className="text-[11px] text-muted-foreground text-center">{t("businessDashboard.ordersReceived")}</span>
                    </div>
                    <div className="rounded-lg border p-3 flex flex-col items-center gap-1">
                      <Eye className="h-5 w-5 text-primary" />
                      <span className="text-2xl font-bold">{stats.profile_views}</span>
                      <span className="text-[11px] text-muted-foreground text-center">{t("businessDashboard.profileViews")}</span>
                    </div>
                    <div className="rounded-lg border p-3 flex flex-col items-center gap-1">
                      <MessageCircle className="h-5 w-5 text-[#25D366]" />
                      <span className="text-2xl font-bold">{stats.whatsapp_clicks}</span>
                      <span className="text-[11px] text-muted-foreground text-center">{t("businessDashboard.whatsappContacts")}</span>
                    </div>
                    <div className="rounded-lg border p-3 flex flex-col items-center gap-1">
                      <Phone className="h-5 w-5 text-secondary-foreground" />
                      <span className="text-2xl font-bold">{stats.call_clicks}</span>
                      <span className="text-[11px] text-muted-foreground text-center">{t("businessDashboard.calls")}</span>
                    </div>
                    <div className="rounded-lg border p-3 flex flex-col items-center gap-1">
                      <MessageSquareText className="h-5 w-5 text-muted-foreground" />
                      <span className="text-2xl font-bold">{profileCounts?.reviews ?? "—"}</span>
                      <span className="text-[11px] text-muted-foreground text-center">{t("businessDashboard.comments")}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>


              <Card>
                <CardContent className="space-y-3 p-4">
                  <h2 className="font-semibold">{t("restaurantSetup.resetTitle")}</h2>
                  <p className="text-sm text-muted-foreground">{t("restaurantSetup.resetDescription")}</p>
                  <Button variant="outline" className="text-destructive" onClick={() => setResetOpen(true)}>
                    {t("restaurantSetup.resetButton")}
                  </Button>
                </CardContent>
              </Card>
              <ConfirmDialog open={resetOpen} onOpenChange={setResetOpen}
                title={t("restaurantSetup.resetTitle")} description={t("restaurantSetup.resetConfirm")}
                confirmLabel={t("restaurantSetup.resetButton")} busy={resettingOperation} destructive
                onConfirm={() => void resetOperation()} />

              {user && <details className="rounded-xl border bg-card">
                <summary className="cursor-pointer p-4 font-semibold">{t("restaurantPos.offerHistory")}</summary>
                <RestaurantOfferHistory businessId={profile.id} userId={user.id} />
              </details>}

              {/* View public page */}
              <Link to={`/loja/${profile.id}`} className="block">
                <Button variant="outline" className="w-full min-h-12 text-base">
                  {t("businessDashboard.viewPublic")}
                </Button>
              </Link>
            </TabsContent>}
          </Tabs>
        )}
      </main>
      </RestaurantPrintContext.Provider>
    </div>
  );
};

export default BusinessDashboard;

/** Um total da aba Vendas: em linha no telemóvel, em coluna a partir de 640px.
 *  `sm:contents` desfaz o bloco da esquerda para o `order` arrumar rótulo,
 *  valor e detalhe um por baixo do outro. */
const CartaoVenda = ({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe: string }) => (
  <Card>
    <CardContent className="flex items-center justify-between gap-3 p-3 sm:flex-col sm:justify-center sm:gap-1 sm:text-center">
      <div className="min-w-0 sm:contents">
        <span className="block text-[10px] uppercase text-muted-foreground sm:order-1">{rotulo}</span>
        <span className="block text-[10px] text-muted-foreground sm:order-3">{detalhe}</span>
      </div>
      <span className="shrink-0 whitespace-nowrap text-lg font-bold sm:order-2">{valor}</span>
    </CardContent>
  </Card>
);
