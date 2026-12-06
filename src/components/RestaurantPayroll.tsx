import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { printTicket } from "@/lib/restaurantPrint";
import { useRestaurantPrint } from "@/components/RestaurantPrintContext";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { todayInBissau } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";

type Employee = Database["public"]["Tables"]["restaurant_employees"]["Row"];
const maxCfa = 9999999999999;

export function RestaurantPayroll({ businessId, businessName }: { businessId: string; businessName: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [creationOpen, setCreationOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [editingCategory, setEditingCategory] = useState("");
  const [newEmployeeCategory, setNewEmployeeCategory] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [name, setName] = useState("");
  const [start, setStart] = useState(todayInBissau);
  const [salary, setSalary] = useState("");
  const [first, setFirst] = useState("");
  const key = ["restaurant-employees", businessId];
  const employees = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_employees").select("*")
        .eq("business_id", businessId).order("name").order("id");
      if (error) throw error;
      return data;
    },
  });
  const categoryKey = ["restaurant-employee-categories", businessId];

  const categories = useQuery({
    queryKey: categoryKey,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("restaurant_employee_categories")
        .select("*")
        .eq("business_id", businessId)
        .order("name");
      if (error) throw error;
      return data;
    },
  });

  const saveCategory = useMutation({
    mutationFn: async () => {
      const category = categoryName.trim();
      if (!category) throw new Error(t("payroll.categoryName"));

      if (editingCategory) {
        const { error } = await supabase
          .from("restaurant_employee_categories")
          .update({ name: category })
          .eq("business_id", businessId)
          .eq("id", editingCategory)
          .select("id")
          .single();
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("restaurant_employee_categories")
          .insert({ business_id: businessId, name: category });
        if (error) throw error;
      }
    },
    onSuccess: async () => {
      setCategoryName("");
      setEditingCategory("");
      await qc.invalidateQueries({ queryKey: categoryKey });
      toast.success(t("restaurantOps.saved"));
    },
    onError: (error) => toast.error(error.message),
  });

  const assignCategory = useMutation({
    mutationFn: async (input: {
      employeeId: string;
      categoryId: string;
    }) => {
      const { error } = await supabase
        .from("restaurant_employees")
        .update({ category_id: input.categoryId || null })
        .eq("business_id", businessId)
        .eq("id", input.employeeId)
        .select("id")
        .single();
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      toast.success(t("restaurantOps.saved"));
    },
    onError: (error) => toast.error(error.message),
  });

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.from("restaurant_employees").insert({
        business_id: businessId, name: name.trim(), started_on: start,
        monthly_salary: Number(salary), first_month_salary: Number(first),
        category_id: newEmployeeCategory || null,
      }).select("id").single();
      if (error) throw error;
      return data.id;
    },
    onSuccess: (id) => {
      setEmployeeId(id);
      setCreationOpen(false);
      setName(""); setSalary(""); setFirst("");
      setNewEmployeeCategory("");
      void qc.invalidateQueries({ queryKey: key });
      toast.success(t("restaurantOps.saved"));
    },
    onError: (error) => toast.error(error.message),
  });
  const employee = employees.data?.find((item) => item.id === employeeId);
  return <section className="max-w-3xl space-y-4 rounded-xl border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">{t("payroll.title")}</h2>
      <Dialog open={categoriesOpen} onOpenChange={setCategoriesOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline">
            {t("payroll.manageCategories")}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("payroll.manageCategories")}</DialogTitle>
            <DialogDescription>
              {t("payroll.categoryDescription")}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            if (categoryName.trim() && !saveCategory.isPending)
              saveCategory.mutate();
          }}>
            <label className="text-sm">
              {t("payroll.categoryName")}
              <Input required maxLength={120}
                value={categoryName}
                disabled={saveCategory.isPending}
                onChange={(event) => setCategoryName(event.target.value)}
              />
            </label>
            <Button disabled={!categoryName.trim() || saveCategory.isPending}>
              {editingCategory ? t("common.save") : t("payroll.addCategory")}
            </Button>
            {editingCategory && <Button type="button" variant="ghost"
              disabled={saveCategory.isPending}
              onClick={() => {
                setEditingCategory("");
                setCategoryName("");
              }}>
              {t("payroll.cancelCategoryEdit")}
            </Button>}
          </form>
          {categories.isPending && <p>{t("common.loading")}</p>}
          {categories.isError && <Button variant="outline"
            onClick={() => void categories.refetch()}>
            {t("common.tryAgain")}
          </Button>}
          {categories.data?.length === 0 &&
            <p className="text-sm text-muted-foreground">
              {t("payroll.noCategories")}
            </p>}
          <div className="divide-y">
            {categories.data?.map((category) => (
              <div key={category.id}
                className="flex items-center justify-between gap-2 py-2">
                <span className="break-words">{category.name}</span>
                <Button type="button" variant="outline" size="sm"
                  disabled={saveCategory.isPending}
                  onClick={() => {
                    setEditingCategory(category.id);
                    setCategoryName(category.name);
                  }}>
                  {t("payroll.editCategory")}
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={creationOpen} onOpenChange={(open) => { if (!create.isPending) setCreationOpen(open); }}>
        <DialogTrigger asChild><Button type="button">{t("payroll.add")}</Button></DialogTrigger>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("payroll.add")}</DialogTitle>
            <DialogDescription>{t("payroll.employeeSetup")}</DialogDescription>
          </DialogHeader>
          <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
            event.preventDefault();
            if (!create.isPending && name.trim() && first !== "") create.mutate();
          }}>
            <label className="text-sm">{t("restaurantPos.employeeName")}
              <Input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="text-sm">{t("payroll.start")}
              <Input type="date" required min="1900-01-01" max="9998-12-31" value={start} onChange={(event) => setStart(event.target.value)} />
            </label>
            <label className="text-sm">{t("payroll.salary")}
              <Input type="number" required min="1" max={maxCfa} step="1" value={salary} onChange={(event) => setSalary(event.target.value)} />
            </label>
            <label className="text-sm">{t("payroll.first")}
              <Input type="number" required min="0" max={maxCfa} step="1" value={first} onChange={(event) => setFirst(event.target.value)} />
            </label>
            <label className="text-sm">{t("payroll.category")}
              <select className="block h-10 w-full rounded-md border bg-background px-2"
                value={newEmployeeCategory}
                disabled={!categories.isSuccess}
                onChange={(event) => setNewEmployeeCategory(event.target.value)}>
                <option value="">{t("payroll.noCategory")}</option>
                {categories.data?.map((category) =>
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                )}
              </select>
            </label>
            <Button className="sm:justify-self-start" disabled={create.isPending}>{t("common.save")}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
    {employees.isPending && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
    {employees.isError && <Button variant="outline" onClick={() => void employees.refetch()}>{t("common.tryAgain")}</Button>}
    {employees.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("payroll.noEmployees")}</p>}
    {!!employees.data?.length && <ul className="divide-y rounded-lg border">
      {employees.data.map((item) => <li key={item.id}>
        <button type="button" aria-pressed={item.id === employeeId} onClick={() => setEmployeeId(item.id)}
          className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-left hover:bg-muted/60 aria-pressed:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 break-words font-medium">
            {item.name}
            <span className="block text-xs font-normal text-muted-foreground">
              {categories.isSuccess
                ? categories.data.find((category) => category.id === item.category_id)?.name
                  ?? t("payroll.noCategory")
                : categories.isPending ? t("common.loading") : "—"}
            </span>
          </span>
          <span className="shrink-0 text-sm">{formatCFA(item.monthly_salary)}</span>
        </button>
      </li>)}
    </ul>}
    {employee && <div className="rounded-lg border p-3">
      <label className="text-sm font-medium">
        {t("payroll.category")} — {employee.name}
        <select
          className="mt-2 block h-10 w-full rounded-md border bg-background px-2"
          value={employee.category_id || ""}
          disabled={!categories.isSuccess || assignCategory.isPending}
          onChange={(event) => assignCategory.mutate({
            employeeId: employee.id,
            categoryId: event.target.value,
          })}>
          <option value="">{t("payroll.noCategory")}</option>
          {categories.data?.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </label>
    </div>}
    {employee && <EmployeePayroll key={employee.id} employee={employee} businessName={businessName} />}
  </section>;
}

function EmployeePayroll({ employee, businessName }: { employee: Employee; businessName: string }) {
  const { t, i18n } = useTranslation();
  const { business } = useRestaurantPrint();
  const qc = useQueryClient();
  const today = todayInBissau();
  const firstMonth = employee.started_on.slice(0, 7);
  const [month, setMonth] = useState(today.slice(0, 7) < firstMonth ? firstMonth : today.slice(0, 7));
  const [monthAmount, setMonthAmount] = useState<string>();
  const [paidOn, setPaidOn] = useState(today);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const pendingRequest = useRef<{ key: string; id: string }>();
  const payrollKey = ["restaurant-payroll", employee.id];
  const year = month.slice(0, 4);
  const from = `${year}-01-01`;
  const until = `${year}-12-31`;
  const history = useQuery({
    queryKey: [...payrollKey, year],
    queryFn: async () => {
      const [bills, payments] = await Promise.all([
        supabase.from("restaurant_payroll_months").select("*").eq("employee_id", employee.id).gte("month", from).lte("month", until),
        supabase.from("restaurant_payroll_payments").select("*").eq("employee_id", employee.id).gte("month", from).lte("month", until)
          .order("paid_on", { ascending: false }).order("recorded_at", { ascending: false }),
      ]);
      if (bills.error) throw bills.error;
      if (payments.error) throw payments.error;
      return { bills: bills.data, payments: payments.data };
    },
  });
  const selectedDate = `${month}-01`;
  const dueFor = (date: string) => history.data?.bills.find((bill) => bill.month === date)?.amount
    ?? (date.slice(0, 7) === firstMonth ? employee.first_month_salary : employee.monthly_salary);
  const paidFor = (date: string) => history.data?.payments.reduce((sum, payment) =>
    payment.month === date ? sum + payment.amount : sum, 0) ?? 0;
  const locked = history.data?.bills.some((bill) => bill.month === selectedDate);
  const due = locked || monthAmount === undefined ? dueFor(selectedDate) : Number(monthAmount);
  const remaining = due - paidFor(selectedDate);
  const canPay = history.isSuccess && !!amount && Number(amount) > 0 && Number(amount) <= remaining;
  const pay = useMutation({
    mutationFn: async () => {
      const args = {
        p_employee_id: employee.id, p_month: selectedDate, p_month_amount: due,
        p_paid_on: paidOn, p_amount: Number(amount), p_method: method,
      };
      const key = JSON.stringify(args);
      if (pendingRequest.current?.key !== key) pendingRequest.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("record_restaurant_payroll_payment", { ...args, p_id: pendingRequest.current.id });
      if (error) throw error;
    },
    onSuccess: async () => {
      pendingRequest.current = undefined;
      setAmount(""); setMonthAmount(undefined);
      await Promise.all([
        qc.invalidateQueries({ queryKey: payrollKey }),
        qc.invalidateQueries({ queryKey: ["restaurant-operations-finance", employee.business_id] }),
      ]);
      toast.success(t("restaurantOps.saved"));
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: payrollKey });
      toast.error(error.message);
    },
  });
  const formatMonth = new Intl.DateTimeFormat(i18n.language === "kri" ? "pt" : i18n.language, {
    month: "long", year: "numeric", timeZone: "UTC",
  });
  const monthDates = Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}-01`)
    .filter((date) => date.slice(0, 7) >= firstMonth &&
      (date.slice(0, 7) <= today.slice(0, 7) || date === selectedDate || paidFor(date) > 0));
  return <div className="space-y-3">
    <p className="text-sm"><strong>{employee.name}</strong> · {t("payroll.start")} {employee.started_on} · {t("payroll.salary")} {formatCFA(employee.monthly_salary)}</p>
    <form className="grid items-end gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(event) => {
      event.preventDefault();
      if (canPay && !pay.isPending) pay.mutate();
    }}>
      <label className="text-sm">{t("payroll.month")}
        <Input type="month" required min={firstMonth} max="9998-12" value={month} disabled={pay.isPending} onChange={(event) => {
          if (event.target.value) { setMonth(event.target.value); setAmount(""); setMonthAmount(undefined); }
        }} />
      </label>
      <label className="text-sm">{t("payroll.monthAmount")}
        <Input type="number" required min="0" max={maxCfa} step="1" value={locked ? due : monthAmount ?? due}
          disabled={locked || pay.isPending} onChange={(event) => setMonthAmount(event.target.value)} />
      </label>
      <label className="text-sm">{t("payroll.paidOn")}
        <Input type="date" required min="1900-01-01" max={today} value={paidOn} disabled={pay.isPending} onChange={(event) => setPaidOn(event.target.value)} />
      </label>
      <label className="text-sm">{t("restaurantOps.amount")}
        <Input type="number" required min="1" max={Math.max(0, remaining)} step="1" value={amount}
          disabled={remaining <= 0 || pay.isPending} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <label className="text-sm">{t("cashier.method")}
        <select className="block h-10 w-full rounded-md border bg-background px-2" value={method} disabled={pay.isPending}
          onChange={(event) => setMethod(event.target.value)}>
          <option value="cash">{t("cashier.cash")}</option>
          <option value="orange_money">{t("cashier.orange_money")}</option>
        </select>
      </label>
      <Button disabled={!canPay || pay.isPending}>{t("restaurantOps.recordPayment")}</Button>
    </form>
    {history.isError && <Button variant="outline" onClick={() => void history.refetch()}>{t("common.tryAgain")}</Button>}
    {history.isSuccess && <div className="space-y-2">
      <h3 className="font-semibold">{t("payroll.history")} · {year}</h3>
      {monthDates.map((date) => {
        const paid = paidFor(date);
        const balance = dueFor(date) - paid;
        const state = dueFor(date) === 0 ? "noPayDue" : balance === 0 ? "paid" : paid > 0 ? "partial" : date < `${today.slice(0, 7)}-01` ? "overdue" : "open";
        return <details key={date} className="rounded-md border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            {formatMonth.format(new Date(date))} · {t(`payroll.${state}`)} · {t("restaurantOps.balance")} {formatCFA(balance)}
          </summary>
          <p className="mt-2 text-sm">{t("payroll.monthAmount")} {formatCFA(dueFor(date))} · {t("payroll.paid")} {formatCFA(paid)}</p>
          {history.data.payments.filter((payment) => payment.month === date).map((payment) => (
            <div key={payment.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
              <span>{payment.paid_on} · {t(`cashier.${payment.method}`)} · {formatCFA(payment.amount)}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => {
                try {
                  printTicket(t("payroll.receipt"), {
                    business: { ...business, name: business.name || businessName },
                    meta: [employee.name, formatMonth.format(new Date(date))],
                    rows: [
                      { label: t("payroll.paidOn"), value: payment.paid_on },
                      { label: t("cashier.method"), value: t(`cashier.${payment.method}`) },
                      { label: t("cashierQueue.reference"), detail: payment.id },
                    ],
                    total: { label: t("restaurantOps.amount"), value: formatCFA(payment.amount) },
                  });
                } catch { toast.error(t("orderPrint.failed")); }
              }}>{t("payroll.receipt")}</Button>
            </div>
          ))}
        </details>;
      })}
    </div>}
  </div>;
}
