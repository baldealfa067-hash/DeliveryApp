import { DeliveryNeighborhoodCoverage } from "@/components/DeliveryNeighborhoodCoverage";
import { CustomerContactLinks } from "@/components/CustomerContactLinks";
import { DeliveryContactImageUpload } from "@/components/DeliveryContactImage";
import { IndependentDriverFinance } from "@/components/IndependentDriverOperations";
import { lazy, Suspense, useEffect, useState, useRef } from "react";
import { BUCKET_PRIVADO } from "@/lib/armazenamentoPrivado";
import { AudioPrivado } from "@/components/MediaPrivada";
import { useNavigate } from "react-router-dom";
import {
  MapPin,
  Navigation,
  Package,
  CheckCircle2,
  Clock,
  Loader2,
  Phone,
  Power,
  PowerOff,
  Camera,
  Keyboard,
  Volume2,
} from "lucide-react";
import { latLng } from "leaflet";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import {
  useDriverProfile,
  useToggleAvailability,
  useDriverRestaurantCallback,
  useAvailableDeliveries,
  useMyDeliveries,
  useAcceptDelivery,
  useDeclineDelivery,
  useSubmitDeliveryPhoto,
  useConfirmRestaurantPickup,
  useValidateDeliveryCode,
  useUpdateDeliveryTracking,
  useUpdateDriverLocation,
  type Delivery,
} from "@/hooks/useDrivers";

import { useDriverDeliveryStats, useDriverDailyStats } from "@/hooks/useDriverDeliveryStats";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { TrendingUp, Route } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { PanelHeader } from "@/components/PanelHeader";
import logo from "@/assets/itudoo-logo-preto.png";
import { DeliveryPayload } from "@/components/DeliveryPayload";
import { formatCFA } from "@/lib/format";
const DriverMap = lazy(() => import("@/components/DriverMap"));

/**
 * Qual das duas gravações responde a "onde vou buscar isto?".
 *
 * Um ENVIO traz a voz no próprio pedido, gravada pelo cliente no momento
 * (Fase 7.3). Um pedido de RESTAURANTE traz a do perfil da loja, a mesma em
 * todos os pedidos dela. Nunca há as duas: um envio não tem restaurante, e num
 * pedido de restaurante `pickup_voice_note_url` é sempre nulo.
 *
 * A do pedido vem primeiro de propósito. Se um dia um envio passar a ter loja,
 * a indicação que o cliente gravou para AQUELE envio vale mais que a morada
 * genérica do negócio.
 */
const vozDaRecolha = (d: Delivery): string | null =>
  d.pickup_voice_note_url ?? d.restaurant_voice_note_url ?? null;

const DriverDashboard = () => {
  const { t, i18n } = useTranslation();
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const { data: driver, isLoading: driverLoading } = useDriverProfile(user?.id ?? null);
  const toggleAvailability = useToggleAvailability();
  const callbackConsent = useDriverRestaurantCallback(user?.id);
  const { data: availableDeliveries = [] } = useAvailableDeliveries(driver?.id ?? null);
  const { data: myDeliveries = [] } = useMyDeliveries(!!driver);
  const acceptDelivery = useAcceptDelivery();
  const declineDelivery = useDeclineDelivery();
  const offerExpiry = availableDeliveries[0]?.offer_expires_at;
  const offerId = availableDeliveries[0]?.id;
  useEffect(() => {
    if (offerId && offerExpiry && Date.parse(offerExpiry) > Date.now()) {
      navigator.vibrate?.([250, 120, 250]);
    }
  }, [offerId, offerExpiry]);
  const [offerClock, setOfferClock] = useState(Date.now);
  useEffect(() => {
    if (!offerExpiry) return;
    setOfferClock(Date.now());
    const timer = window.setInterval(() => setOfferClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [offerExpiry]);
  const offerSeconds = offerExpiry
    ? Math.max(0, Math.ceil((Date.parse(offerExpiry) - offerClock) / 1000))
    : 0;
  const responding = acceptDelivery.isPending || declineDelivery.isPending;

  const updateTracking = useUpdateDeliveryTracking();
  const updateDriverLocation = useUpdateDriverLocation();

  const { data: deliveryStats } = useDriverDeliveryStats(driver?.id ?? null);
  const { data: dailyStats = [] } = useDriverDailyStats(driver?.id ?? null);

  const [proofDialogOpen, setProofDialogOpen] = useState(false);
  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [codeDeliveryId, setCodeDeliveryId] = useState<string | null>(null);
  const [deliveryCode, setDeliveryCode] = useState("");
  const validateCode = useValidateDeliveryCode();
  const confirmRestaurantPickup = useConfirmRestaurantPickup();
  const [submittingProof, setSubmittingProof] = useState(false);
  const createProof = useSubmitDeliveryPhoto();
  const [driverPosition, setDriverPosition] = useState<{ lat: number; lng: number } | null>(null);
  const offerDistances = new Intl.NumberFormat(i18n.language, {
    style: "unit", unit: "kilometer", maximumFractionDigits: 2,
  });
  const distanceToPickup = ({ restaurant_lat, restaurant_lng }: Pick<Delivery, "restaurant_lat" | "restaurant_lng">) => {
    if (!driverPosition || restaurant_lat == null || restaurant_lng == null
      || Math.abs(restaurant_lat) > 90 || Math.abs(restaurant_lng) > 180) return null;
    return offerDistances.format(latLng(driverPosition.lat, driverPosition.lng).distanceTo([restaurant_lat, restaurant_lng]) / 1000);
  };
  const photoInputRef = useRef<HTMLInputElement>(null);
  const lastLocationPushRef = useRef(0);
  const [locationDialogOpen, setLocationDialogOpen] = useState(false);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [checkingLocation, setCheckingLocation] = useState(false);
  const checkingLocationRef = useRef(false);

  const requestLocation = async () => {
    if (checkingLocationRef.current) return;
    checkingLocationRef.current = true;
    setCheckingLocation(true);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error("Geolocation unavailable"));
          return;
        }
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true, maximumAge: 0, timeout: 15000,
        });
      });
      const coords = { lat: position.coords.latitude, lng: position.coords.longitude };
      await updateDriverLocation.mutateAsync(coords);
      lastLocationPushRef.current = Date.now();
      setDriverPosition(coords);
      setLocationConfirmed(true);
      if (!driver?.is_available) await toggleAvailability.mutateAsync();
      setLocationDialogOpen(false);
    } catch {
      setLocationConfirmed(false);
      setLocationDialogOpen(true);
    } finally {
      setCheckingLocation(false);
      checkingLocationRef.current = false;
    }
  };

  // Auto-update location — must be before any early returns (Rules of Hooks)
  // Refs para o callback do GPS ler sempre o estado actual (ver o comentario
  // dentro do watchPosition) sem que o watch tenha de ser recriado.
  const minhasEntregasRef = useRef(myDeliveries);
  minhasEntregasRef.current = myDeliveries;
  const atualizarTrackingRef = useRef(updateTracking.mutate);
  atualizarTrackingRef.current = updateTracking.mutate;
  const atualizarPosicaoRef = useRef(updateDriverLocation.mutate);
  atualizarPosicaoRef.current = updateDriverLocation.mutate;

  const hasActiveDelivery = myDeliveries.some(d => ["aceite", "recolhido", "em_entrega"].includes(d.status));
  const driverAvailable = Boolean(driver?.is_available);
  const needsLocation = driverAvailable || hasActiveDelivery;
  useEffect(() => {
    if (!needsLocation) {
      setDriverPosition(null);
      return;
    }
    let watching = true;
    let sendingLocation = false;
    const markLocationMissing = (permissionDenied = false) => {
      if (!watching || (!permissionDenied && Date.now() - lastLocationPushRef.current < 120000)) return;
      setLocationConfirmed(false);
    };
    const publishPosition = (position: GeolocationPosition) => {
      if (!watching || Date.now() - position.timestamp > 15000 || sendingLocation ||
        Date.now() - lastLocationPushRef.current < 25000) return;
      sendingLocation = true;
      atualizarPosicaoRef.current({ lat: position.coords.latitude, lng: position.coords.longitude }, {
        onSuccess: () => {
          if (!watching) return;
          lastLocationPushRef.current = Date.now();
          setLocationConfirmed(true);
        },
        onError: () => markLocationMissing(),
        onSettled: () => { sendingLocation = false; },
      });
    };
    const refreshLocation = () => {
      if (!navigator.geolocation) {
        markLocationMissing();
        return;
      }
      navigator.geolocation.getCurrentPosition(publishPosition, (error) => markLocationMissing(error.code === 1), {
        enableHighAccuracy: true, maximumAge: 10000, timeout: 10000,
      });
    };
    const heartbeat = window.setInterval(() => {
      markLocationMissing();
      refreshLocation();
    }, 45000);
    const resumeLocation = () => {
      if (document.visibilityState !== "visible") return;
      markLocationMissing();
      refreshLocation();
    };
    document.addEventListener("visibilitychange", resumeLocation);
    if (!navigator.geolocation) markLocationMissing();
    const watchId = navigator.geolocation?.watchPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setDriverPosition(coords);

        publishPosition(pos);

        // Le-se da REF, nao da variavel capturada. Este callback nasce quando o
        // motorista liga a disponibilidade -- nessa altura a lista de entregas
        // esta vazia -- e o efeito so volta a correr se a disponibilidade mudar.
        // Ao ler `myDeliveries` directamente, uma entrega aceite DEPOIS nunca era
        // vista: no fluxo normal (ligar -> aceitar) o tracking nunca era enviado e
        // o cliente nunca via o motorista a mexer-se (§52). Com a ref le-se
        // sempre a lista actual sem reiniciar o watchPosition.
        const deliveryId = minhasEntregasRef.current
          .find((d) => ["aceite", "recolhido", "em_entrega"].includes(d.status))?.id ?? "";
        if (deliveryId) {
          atualizarTrackingRef.current({ ...coords, deliveryId });
        }
      },
      (error) => markLocationMissing(error.code === 1),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );
    return () => {
      watching = false;
      document.removeEventListener("visibilitychange", resumeLocation);
      window.clearInterval(heartbeat);
      if (watchId !== undefined) navigator.geolocation?.clearWatch(watchId);
    };
  }, [driverAvailable, needsLocation]);

  if (!loading && !user) {
    return (
      <div className="min-h-screen bg-background">
        <header className="border-b">
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
            <img src={logo} alt="iTudoo" className="h-8 w-auto" />
            <LanguageSelector />
          </div>
        </header>
        <main className="max-w-2xl mx-auto px-4 py-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
          <Navigation className="h-12 w-12 text-muted-foreground/40 mb-4" />
          <h1 className="text-xl font-bold mb-2">{t("driverDashboard.registerTitle")}</h1>
          <Button onClick={() => navigate("/login")}>{t("auth.loginTab")}</Button>
        </main>
      </div>
    );
  }

  if (loading || driverLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const compressImage = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const MAX = 800;
          const ratio = Math.min(MAX / img.width, MAX / img.height, 1);
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * ratio);
          canvas.height = Math.round(img.height * ratio);
          canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.7));
        };
        img.src = e.target?.result as string;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoPreview(null);
    try {
      setPhotoPreview(await compressImage(file));
    } catch {
      toast.error(t("driverDashboard.proofInvalidPhoto"));
    }
  };

  const handleProofSubmit = async () => {
    if (!selectedDeliveryId || !photoPreview || submittingProof) return;
    setSubmittingProof(true);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        if (!navigator.geolocation) return reject(new Error(t("driverDashboard.proofGpsRequired")));
        navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error(t("driverDashboard.proofGpsRequired"))),
          { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
      });
      if (position.coords.accuracy > 100) throw new Error(t("driverDashboard.proofGpsRequired"));
      await updateDriverLocation.mutateAsync({ lat: position.coords.latitude, lng: position.coords.longitude });
      await createProof.mutateAsync({ deliveryId: selectedDeliveryId, stage: "pickup", photo: photoPreview });
      setProofDialogOpen(false);
      setPhotoPreview(null);
      setSelectedDeliveryId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("driverDashboard.proofRequired"));
    } finally {
      setSubmittingProof(false);
    }
  };

  const activeDeliveries = myDeliveries.filter(d => ["aceite", "recolhido", "em_entrega"].includes(d.status));
  const activeDelivery = activeDeliveries[0];
  const completedDeliveries = myDeliveries.filter(d => d.status === "entregue")
    .sort((a, b) => Date.parse(b.delivered_at ?? b.created_at) - Date.parse(a.delivered_at ?? a.created_at));

  // Not registered
  if (!driver) {
    return (
      <div className="min-h-screen bg-background">
        <header className="border-b">
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
            <img src={logo} alt="iTudoo" className="h-8 w-auto" />
            <LanguageSelector />
          </div>
        </header>
        <main className="max-w-2xl mx-auto px-4 py-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
          <Navigation className="h-12 w-12 text-muted-foreground/40 mb-4" />
          <h1 className="text-xl font-bold mb-2">{t("driverDashboard.registerTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("auth.partnerManagedByAdmin")}</p>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Saída para a app pública: um motorista navega e encomenda como
          qualquer pessoa (§9). */}
      <PanelHeader onLogout={() => signOut().then(() => navigate("/"))} />

      <main className="max-w-2xl mx-auto px-4 py-6 pb-[calc(env(safe-area-inset-bottom))]">
        {/* Driver Info + Availability Toggle */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold">{driver.name}</h1>
            <p className="text-sm text-muted-foreground flex items-center gap-1">
              {t(`driverDashboard.vehicle.${driver.vehicle_type}`)}
              <Badge variant={driver.is_available && locationConfirmed ? "default" : "secondary"} className="ml-1 text-[10px]">
                {driver.is_available ? t(locationConfirmed ? "driverDashboard.available" : "driverDashboard.gpsPending") : t("driverDashboard.offline")}
              </Badge>
            </p>
          </div>
          <Button
            variant={driver.is_available ? "destructive" : "default"}
            size="sm"
            onClick={() => {
              if (driver.is_available) {
                toggleAvailability.mutate(undefined, { onSuccess: () => {
                  lastLocationPushRef.current = 0;
                  setLocationConfirmed(false);
                  setLocationDialogOpen(false);
                } });
              } else {
                setLocationDialogOpen(true);
              }
            }}
            disabled={toggleAvailability.isPending || checkingLocation}
            className="gap-1"
          >
            {driver.is_available ? <PowerOff className="h-4 w-4" /> : <Power className="h-4 w-4" />}
            {driver.is_available ? t("driverDashboard.goOffline") : t("driverDashboard.goOnline")}
          </Button>
        </div>

        <Dialog open={locationDialogOpen} onOpenChange={setLocationDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("driverDashboard.gpsRequired")}</DialogTitle>
              <DialogDescription>{t("driverDashboard.gpsRequiredHint")}</DialogDescription>
            </DialogHeader>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>{t("driverDashboard.gpsTurnOn")}</li>
              <li>{t("driverDashboard.gpsAllowBrowser")}</li>
              <li>{t("driverDashboard.gpsUnblock")}</li>
            </ol>
            <DialogFooter>
              <Button type="button" onClick={() => void requestLocation()} disabled={checkingLocation}>
                {checkingLocation ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
                {t("driverDashboard.enableGps")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {driver.is_available && !locationConfirmed && (
          <Button type="button" variant="outline" className="mb-4" onClick={() => setLocationDialogOpen(true)}>
            {t("driverDashboard.enableGps")}
          </Button>
        )}

        {typeof callbackConsent.allowed === "boolean" && (
          <div className="mb-4 space-y-1 rounded-lg border p-3 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={callbackConsent.allowed}
                disabled={callbackConsent.change.isPending}
                onChange={(event) => callbackConsent.change.mutate(event.target.checked)} />
              <span>{t("driverCallbacks.consent")}</span>
            </label>
            {callbackConsent.change.isError && <p role="alert" className="text-destructive">{t("common.error")}</p>}
          </div>
        )}

        {driver.fleet_id === null && <DeliveryContactImageUpload kind="driver" id={driver.id} />}

        {/* Stats — today */}
        <div className="grid grid-cols-3 gap-3 mb-4">
          <Card>
            <CardContent className="p-3 flex flex-col items-center gap-1">
              <Package className="h-5 w-5 text-primary" />
              <span className="text-2xl font-bold">{completedDeliveries.length}</span>
              <span className="text-[10px] text-muted-foreground text-center">{t("driverDashboard.delivered")}</span>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3 flex flex-col items-center gap-1">
              <Clock className="h-5 w-5 text-yellow-600" />
              <span className="text-2xl font-bold">{activeDeliveries.length}</span>
              <span className="text-[10px] text-muted-foreground text-center">{t("driverDashboard.active")}</span>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3 flex flex-col items-center gap-1">
              <Navigation className="h-5 w-5 text-success" />
              <span className="text-2xl font-bold">{availableDeliveries.length}</span>
              <span className="text-[10px] text-muted-foreground text-center">{t("driverDashboard.available")}</span>
            </CardContent>
          </Card>
        </div>

        {/* Extended stats — week, month, distance */}
        {deliveryStats && (
          <Card className="mb-4">
            <CardContent className="p-4 space-y-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5" /> {t("driverDashboard.statsTitle")}
              </p>
              <div className="grid grid-cols-3 gap-3">
                <div className="text-center">
                  <p className="text-[10px] text-muted-foreground uppercase">{t("driverDashboard.today")}</p>
                  <p className="text-lg font-bold text-primary">{formatCFA(deliveryStats.today_earnings)}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {deliveryStats.today_count} {t("driverDashboard.deliveries")}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] text-muted-foreground uppercase">{t("driverDashboard.last7days")}</p>
                  <p className="text-lg font-bold text-primary">{formatCFA(deliveryStats.week_earnings)}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {deliveryStats.week_count} {t("driverDashboard.deliveries")}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] text-muted-foreground uppercase">{t("driverDashboard.thisMonth")}</p>
                  <p className="text-lg font-bold text-primary">{formatCFA(deliveryStats.month_earnings)}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {deliveryStats.month_count} {t("driverDashboard.deliveries")}
                  </p>
                </div>
              </div>

              {/* Km em linha secundaria: sao distancia em linha recta entre
                  restaurante e cliente, nao percurso medido. §40 diz para nao os
                  apresentar como se fossem precisos -- por isso nao competem com
                  o dinheiro, que esse e' exacto. */}
              <p className="text-[10px] text-muted-foreground flex items-center justify-center gap-1 pt-1">
                <Route className="h-3 w-3" />
                {t("driverDashboard.totalDistance")}: {deliveryStats.week_distance.toFixed(1)} km ({t("driverDashboard.last7days")})
              </p>
              {dailyStats.length > 0 && (
                <ResponsiveContainer width="100%" height={150}>
                  <BarChart data={dailyStats}>
                    <XAxis
                      dataKey="day"
                      tickFormatter={(v) => new Date(v).toLocaleDateString(undefined, { weekday: "short" })}
                      tick={{ fontSize: 10 }}
                    />
                    <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                    <Tooltip
                      formatter={(v: number, name: string) => [v, name === "delivery_count" ? t("driverDashboard.deliveries") : "km"]}
                      labelFormatter={(v) => new Date(v).toLocaleDateString()}
                    />
                    <Bar dataKey="delivery_count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        )}

        {activeDelivery && (
          <Suspense fallback={null}>
            <DriverMap key={activeDelivery.id} driverPosition={driverPosition} activeDelivery={activeDelivery} />
          </Suspense>
        )}

        {activeDeliveries.map(delivery => {
          const pickup = delivery.status === "aceite";
          const requiresPickupPhoto = pickup && !delivery.restaurant_pickup;
          const lat = pickup ? delivery.restaurant_lat : delivery.customer_lat;
          const lng = pickup ? delivery.restaurant_lng : delivery.customer_lng;
          const hasPoint = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)
            && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
          const nearby = hasPoint && driverPosition &&
            latLng(driverPosition.lat, driverPosition.lng).distanceTo([lat, lng]) <= 100;
          return (
            <Card key={delivery.id} id={`delivery-${delivery.id}`} className="mb-4 border-2 border-primary/50 bg-primary/5">
              <CardContent className="p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-primary mb-2">
                  #{delivery.order_number ?? delivery.id.slice(0, 8)} ·
                  {delivery.status === "aceite"
                    ? "🛵 " + t("driverDashboard.onTheWayToRestaurant")
                    : "📦 " + t("driverDashboard.onTheWayToCustomer")}
                </p>
                {/* Nome e morada por inteiro (a morada em duas linhas), e o botão de
                    ligar por baixo: lado a lado, o botão empurrava os dois para
                    reticências e o motorista não lia a morada toda. */}
                <div className="space-y-2">
                  <div className="min-w-0">
                    <p className="text-base font-bold break-words">
                      {delivery.status === "aceite"
                        ? delivery.restaurant_name
                        : delivery.customer_name}
                    </p>
                    <p className="line-clamp-2 text-sm text-muted-foreground">
                      {delivery.status === "aceite"
                        ? delivery.restaurant_address
                        : delivery.customer_address}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {delivery.restaurant_phone && (
                      <a href={`tel:${delivery.restaurant_phone.replace(/\s/g, "")}`}
                        className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-primary/10 px-3 text-sm font-medium text-primary">
                        <Phone className="h-4 w-4" /> {t("driverDashboard.callRestaurant")}
                      </a>
                    )}
                    {["recolhido", "em_entrega"].includes(delivery.status) && delivery.customer_phone && (
                      <CustomerContactLinks phone={delivery.customer_phone} />
                    )}
                  </div>
                </div>
                {/* Fase 7.3 — a voz da RECOLHA aparece ANTES da de entrega e some
                    depois de recolher: o motorista tem duas gravações e precisa
                    delas em momentos diferentes. Enquanto não recolheu, o sítio
                    que lhe interessa é a origem (§51 — nada desnecessário a
                    competir com a acção actual).

                    As duas fontes partilham este slot porque respondem à mesma
                    pergunta — "onde vou buscar isto?" — e nunca coexistem: um
                    envio tem `pickup_voice_note_url` e não tem restaurante; um
                    pedido de restaurante é o contrário. Dois blocos separados
                    davam ao motorista duas caixas para a mesma coisa, uma delas
                    sempre vazia. */}
                {vozDaRecolha(delivery) && delivery.status !== "recolhido" && (
                  <BlocoVoz tom="recolha" etiqueta={t("driverDashboard.whereToPickUp")} refFicheiro={vozDaRecolha(delivery) as string} />
                )}
                {/* Voice note from customer */}
                {delivery.voice_note_url && (
                  <BlocoVoz tom="entrega" etiqueta={t("driverDashboard.voiceDirectionFrom", { name: delivery.customer_name ?? t("driverDashboard.voiceDirection") })} refFicheiro={delivery.voice_note_url} />
                )}
                <DeliveryPayload items={delivery.items} orderTotal={delivery.order_total}
                  deliveryFee={delivery.delivery_fee} paymentMethod={delivery.payment_method} paymentStatus={delivery.payment_status} />
                {requiresPickupPhoto && !nearby && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    {t(!hasPoint ? "driverDashboard.proofMissingPoint" : !driverPosition
                      ? "driverDashboard.proofGpsRequired" : "driverDashboard.proofGetCloser")}
                  </p>
                )}
                <Button className="mt-3 h-12 w-full" disabled={(requiresPickupPhoto && !nearby) || confirmRestaurantPickup.isPending} onClick={() => {
                  if (!pickup) {
                    setDeliveryCode("");
                    setCodeDeliveryId(delivery.id);
                    return;
                  }
                  if (!requiresPickupPhoto) {
                    confirmRestaurantPickup.mutate(delivery.id, {
                      onSuccess: () => toast.success(t("driverDashboard.pickupConfirmed")),
                      onError: (error) => toast.error(error.message || t("driverDashboard.proofRequired")),
                    });
                    return;
                  }
                  setSelectedDeliveryId(delivery.id);
                  setPhotoPreview(null);
                  setProofDialogOpen(true);
                }}>
                  {requiresPickupPhoto ? <Camera aria-hidden="true" />
                    : pickup ? <Package aria-hidden="true" /> : <Keyboard aria-hidden="true" />}
                  {t(requiresPickupPhoto ? "driverDashboard.pickupPhoto"
                    : pickup ? "driverDashboard.confirmPickup" : "deliveryConfirmation.enterCode")}
                </Button>
              </CardContent>
            </Card>
          );
        })}

        {/* Tabs */}
        <Tabs defaultValue="available">
          <TabsList className="w-full flex-wrap justify-start h-auto p-1 bg-muted/50">
            <TabsTrigger value="available" className="gap-1.5 text-xs">
              <Navigation className="h-3.5 w-3.5" />
              {t("driverDashboard.availableDeliveries")}
              {availableDeliveries.length > 0 && (
                <Badge className="ml-1 h-4 min-w-[16px] text-[9px] px-1">{availableDeliveries.length}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-1.5 text-xs">
              <Package className="h-3.5 w-3.5" />
              {t("driverDashboard.myDeliveries")}
            </TabsTrigger>
            <TabsTrigger value="coverage" className="text-xs">{t("deliveryCoverage.tab")}</TabsTrigger>
            {driver.fleet_id === null && (
              <>
                <TabsTrigger value="finance" className="text-xs">{t("fleetDashboard.tabFinance")}</TabsTrigger>
              </>
            )}
          </TabsList>

          <TabsContent value="coverage">
            <DeliveryNeighborhoodCoverage key={driver.id} scope={{ kind: "driver", id: driver.id, fleetId: driver.fleet_id }} />
          </TabsContent>
          {driver.fleet_id === null && (
            <>
              <TabsContent value="finance"><IndependentDriverFinance driverId={driver.id} monthEarnings={deliveryStats?.month_earnings} /></TabsContent>
            </>
          )}

          <TabsContent value="available">
            {availableDeliveries.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-sm">
                {activeDelivery ? (
                  <Button asChild variant="outline">
                    <a href={`#delivery-${activeDelivery.id}`}>{t("driverDashboard.viewActiveDelivery")}</a>
                  </Button>
                ) : t("driverDashboard.noAvailable")}
              </div>
            ) : (
              <div className="flex flex-col gap-3 mt-3">
                {availableDeliveries.map((d) => {
                  const pickupDistance = distanceToPickup(d);
                  return (
                    <Card key={d.id}>
                      {/* O botão vai POR BAIXO, a toda a largura. Numa coluna à
                          direita ocupava a altura toda do cartão e deixava o
                          conteúdo espremido, com as moradas cortadas. */}
                      <CardContent className="p-3">
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-base font-bold break-words">{d.restaurant_name}</p>
                          <p className="line-clamp-2 text-sm text-muted-foreground">📍 {d.restaurant_address ?? t("driverDashboard.notAvailable")}</p>
                          <p className="line-clamp-2 text-sm text-muted-foreground">🏠 {d.customer_address ?? t("driverDashboard.notAvailable")}</p>
                          {d.distance_km != null && (
                            <p className="text-sm text-muted-foreground">
                              {t("deliveryTariff.tripDistance", { distance: offerDistances.format(d.distance_km) })}
                            </p>
                          )}
                          {pickupDistance && (
                            <p className="text-sm text-muted-foreground">
                              {t("deliveryTariff.toPickup", { distance: pickupDistance })}
                            </p>
                          )}
                        </div>
                        <DeliveryPayload
                          items={d.items}
                          orderTotal={d.order_total}
                          deliveryFee={d.delivery_fee}
                          paymentMethod={d.payment_method}
                          paymentStatus={d.payment_status}
                        />
                        <p className="mt-3 text-sm font-medium">
                          {offerSeconds > 0
                            ? t("driverDashboard.offerTime", { seconds: offerSeconds })
                            : t("driverDashboard.offerExpired")}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <Button
                            variant="outline"
                            onClick={() => declineDelivery.mutate(d.id, {
                              onError: () => toast.error(t("driverDashboard.offerUnavailable")),
                            })}
                            disabled={responding || offerSeconds === 0}
                            className="h-12"
                          >
                            {t("driverDashboard.declineOffer")}
                          </Button>
                          <Button
                            onClick={() => acceptDelivery.mutate(d.id, {
                              onError: () => toast.error(t("driverDashboard.offerUnavailable")),
                            })}
                            disabled={responding || offerSeconds === 0}
                            className="h-12 flex-1 text-base"
                          >
                            {t("driverDashboard.accept")}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="history">
            {completedDeliveries.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed bg-card px-4 py-8 text-center">
                <CheckCircle2 className="mx-auto mb-2 h-6 w-6 text-muted-foreground" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">{t("driverDashboard.noCompletedDeliveries")}</p>
              </div>
            ) : (
              <ul className="mt-3 space-y-2">
                {completedDeliveries.map(delivery => (
                  <li key={delivery.id} className="flex items-start gap-3 rounded-xl border bg-card p-3 shadow-card">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-foreground">
                      <CheckCircle2 className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">#{delivery.order_number ?? delivery.id.slice(0, 8)}</p>
                      {delivery.customer_name && <p className="break-words text-sm text-muted-foreground">{delivery.customer_name}</p>}
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-semibold text-success-foreground">{t("driverDashboard.delivered")}</p>
                      {delivery.delivered_at && (
                        <time dateTime={delivery.delivered_at} className="text-xs text-muted-foreground">
                          {new Date(delivery.delivered_at).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" })}
                        </time>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        </Tabs>
      </main>

      <Dialog open={!!codeDeliveryId} onOpenChange={(open) => {
        if (!open && !validateCode.isPending) setCodeDeliveryId(null);
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deliveryConfirmation.enterCode")}</DialogTitle>
            <DialogDescription>{t("deliveryConfirmation.driverHint")}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={async (event) => {
            event.preventDefault();
            if (!codeDeliveryId || deliveryCode.length !== 4 || validateCode.isPending) return;
            try {
              if (!await validateCode.mutateAsync({ deliveryId: codeDeliveryId, code: deliveryCode })) {
                toast.error(t("deliveryConfirmation.invalidCode"));
                return;
              }
              setCodeDeliveryId(null);
              toast.success(t("deliveryConfirmation.confirmed"));
            } catch (error) {
              toast.error((error as { message?: string })?.message || t("deliveryConfirmation.invalidCode"));
            }
          }}>
            <input type="text" inputMode="numeric" maxLength={4} autoComplete="off"
              aria-label={t("deliveryConfirmation.title")} value={deliveryCode}
              onChange={(event) => setDeliveryCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
              className="w-full rounded-md border bg-background p-3 text-center font-mono text-2xl tracking-widest" />
            <Button type="submit" className="w-full" disabled={deliveryCode.length !== 4 || validateCode.isPending}>
              {validateCode.isPending ? t("common.saving") : t("common.confirm")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Photo Proof Dialog */}
      <Dialog open={proofDialogOpen} onOpenChange={(open) => { if (submittingProof) return; setProofDialogOpen(open); if (!open) { setPhotoPreview(null); setSelectedDeliveryId(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("driverDashboard.pickupPhoto")}</DialogTitle>
            <DialogDescription>{t("driverDashboard.proofPackageHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handlePhotoUpload}
            />
            {photoPreview ? (
              <img src={photoPreview} alt="Preview" className="w-full max-h-60 object-contain rounded-lg" />
            ) : (
              <Button variant="outline" onClick={() => photoInputRef.current?.click()} className="gap-2">
                <Camera className="h-4 w-4" /> {t("driverDashboard.takePhoto")}
              </Button>
            )}
          </div>
          <DialogFooter>
            <Button onClick={handleProofSubmit} disabled={!photoPreview || submittingProof}>
              {submittingProof ? t("common.saving") : t("driverDashboard.submitProof")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
};

/** Uma indicação de voz no painel do motorista: a etiqueta numa linha e o
 *  leitor (um botão) por baixo, com a largura toda. Lado a lado, num ecrã de
 *  390px a etiqueta — que não encolhe — espremia o leitor contra a margem. */
const BlocoVoz = ({ tom, etiqueta, refFicheiro }: { tom: "recolha" | "entrega"; etiqueta: string; refFicheiro: string }) => (
  <div
    className={
      tom === "recolha"
        ? "mt-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2.5"
        : "mt-2 rounded-lg border border-pending/40 bg-pending-soft px-3 py-2.5"
    }
  >
    <p
      className={`mb-2 flex items-start gap-1.5 text-caption font-medium ${
        tom === "recolha" ? "text-primary" : "text-pending-foreground"
      }`}
    >
      <Volume2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{etiqueta}</span>
    </p>
    <AudioPrivado bucket={BUCKET_PRIVADO.notasVoz} refFicheiro={refFicheiro} className="w-full" />
  </div>
);

export default DriverDashboard;
