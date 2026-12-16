import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { supabase } from "@/integrations/supabase/client";
import { strongEnoughForOnlineAccount } from "@/lib/restaurantOnlineOrders";

export function AdminRestaurantOnlineAccounts({ restaurants }: { restaurants: { id: string; name: string }[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [businessId, setBusinessId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const key = ["admin-online-accounts"];
  const accounts = useQuery({
    queryKey: key, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_list_restaurant_online_accounts");
      if (error) throw error;
      return data ?? [];
    },
  });
  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke<{ ok?: boolean }>("admin-provision-restaurant-online", {
        body: { businessId, email: email.trim(), password },
      });
      if (error) {
        const response = "context" in error ? error.context : null;
        const body = response instanceof Response ? await response.json().catch(() => null) : null;
        const code = ["forbidden", "invalid", "emailTaken", "uncertain"].includes(body?.error) ? body.error : "failed";
        throw new Error(code);
      }
      if (!data?.ok) throw new Error("uncertain");
    },
    onSuccess: () => {
      setEmail(""); setPassword("");
      toast.success(t("onlineRestaurant.created"));
    },
    onError: (error) => toast.error(t(`onlineRestaurant.errors.${error.message}`)),
    onSettled: () => { void qc.invalidateQueries({ queryKey: key }); },
  });
  const toggle = useMutation({
    mutationFn: async (account: { user_id: string; active: boolean }) => {
      const { error } = await supabase.rpc("admin_set_restaurant_online_access", { p_user_id: account.user_id, p_active: !account.active });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: () => toast.error(t("onlineRestaurant.errors.failed")),
  });
  const ready = !!businessId && !!email.trim() && strongEnoughForOnlineAccount(password);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready && !create.isPending) create.mutate();
  }

  return <section className="space-y-4">
    <h1 className="text-2xl font-bold">{t("onlineRestaurant.title")}</h1>
    <p className="max-w-xl text-sm text-muted-foreground">{t("onlineRestaurant.adminIntro")}</p>
    <Card className="max-w-xl"><CardContent className="p-4 sm:p-6">
      <form onSubmit={submit}>
        <fieldset disabled={create.isPending} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="online-business">{t("onlineRestaurant.restaurant")}</Label>
            <select id="online-business" required value={businessId} onChange={(e) => setBusinessId(e.target.value)}
              className="block min-h-11 w-full rounded-md border bg-background px-3 text-sm">
              <option value="">{t("onlineRestaurant.chooseRestaurant")}</option>
              {[...restaurants].sort((a, b) => a.name.localeCompare(b.name)).map((place) =>
                <option key={place.id} value={place.id}>{place.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="online-email">{t("auth.email")}</Label>
            <Input id="online-email" type="email" autoComplete="off" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="online-initial-password">{t("onlineRestaurant.initialPassword")}</Label>
            <PasswordInput id="online-initial-password" autoComplete="new-password" required minLength={8} maxLength={72}
              value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t("onlineRestaurant.passwordHint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" disabled={!ready || create.isPending}>{t(create.isPending ? "common.saving" : "onlineRestaurant.create")}</Button>
            <Link to="/login?mode=email" target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">{t("onlineRestaurant.login")}</Link>
          </div>
        </fieldset>
      </form>
    </CardContent></Card>

    <h2 className="text-lg font-semibold">{t("onlineRestaurant.accounts")}</h2>
    {accounts.isPending ? <p>{t("common.loading")}</p> : accounts.isError ?
      <Button variant="outline" onClick={() => void accounts.refetch()}>{t("onlineRestaurant.retry")}</Button> :
      accounts.data.length === 0 ? <p className="text-muted-foreground">{t("onlineRestaurant.emptyAccounts")}</p> :
      <ul className="space-y-2 max-w-2xl">{accounts.data.map((account) =>
        <li key={account.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <div className="min-w-0 break-all"><p className="font-medium">{account.business_name}</p>
            <p className="text-sm text-muted-foreground">{account.email}</p></div>
          <Button variant={account.active ? "outline" : "default"} disabled={toggle.isPending} onClick={() => toggle.mutate(account)}>
            {t(account.active ? "onlineRestaurant.disable" : "onlineRestaurant.enable")}
          </Button>
        </li>)}</ul>}
  </section>;
}
