import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantPayroll } from "./RestaurantPayroll";

const db = vi.hoisted(() => ({
  categories: [] as any[],
  employees: [] as any[],
}));

vi.mock("@/components/RestaurantPrintContext", () => ({
  useRestaurantPrint: () => ({
    business: { name: "Restaurante" },
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const filters: Record<string, string> = {};
      let action = "select";
      let payload: any;

      const run = async () => {
        const rows =
          table === "restaurant_employee_categories"
            ? db.categories
            : table === "restaurant_employees"
              ? db.employees : [];

        if (action === "insert") {
          rows.push({ id: "category-1", ...payload });
          return { data: null, error: null };
        }

        const selected = rows.filter(row =>
          Object.entries(filters).every(
            ([key, value]) => row[key] === value
          )
        );

        if (action === "update") {
          selected.forEach(row => Object.assign(row, payload));
        }

        return {
          data: selected.map(row => ({ ...row })),
          error: null,
        };
      };

      const query: any = {
        select: () => query,
        eq: (key: string, value: string) => {
          filters[key] = value;
          return query;
        },
        order: () => query,
        gte: () => query,
        lte: () => query,
        insert: (value: any) => {
          action = "insert";
          payload = value;
          return query;
        },
        update: (value: any) => {
          action = "update";
          payload = value;
          return query;
        },
        single: async () => {
          const result = await run();
          return {
            data: result.data?.[0],
            error: result.error,
          };
        },
        then: (resolve: any, reject: any) =>
          run().then(resolve, reject),
      };
      return query;
    },
  },
}));

it("cria e atribui categorias preservando salarios", async () => {
  await i18n.changeLanguage("pt");

  db.categories = [];
  db.employees = [{
    id: "employee-1",
    business_id: "restaurant",
    name: "Ana",
    started_on: "2026-01-01",
    monthly_salary: 65000,
    first_month_salary: 65000,
    category_id: null,
  }];

  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  render(
    <QueryClientProvider client={client}>
      <RestaurantPayroll
        businessId="restaurant"
        businessName="Restaurante"
      />
    </QueryClientProvider>
  );

  await screen.findByText("Ana");

  fireEvent.click(screen.getByRole("button", {
    name: "Gerir categorias",
  }));

  fireEvent.change(
    screen.getByLabelText("Nome da categoria"),
    { target: { value: "Guarda" } }
  );

  fireEvent.click(screen.getByRole("button", {
    name: "Criar categoria",
  }));

  await screen.findByText("Guarda");

  expect(db.categories).toHaveLength(1);

  fireEvent.keyDown(screen.getByRole("dialog"), {
    key: "Escape",
  });

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  );

  fireEvent.click(screen.getByText("Ana"));

  const category = await screen.findByLabelText("Categoria — Ana");

  fireEvent.change(category, {
    target: { value: "category-1" },
  });

  await waitFor(() =>
    expect(category).toHaveValue("category-1")
  );

  expect(db.employees[0].category_id).toBe("category-1");
  expect(db.employees[0].monthly_salary).toBe(65000);

  fireEvent.change(category, {
    target: { value: "" },
  });

  await waitFor(() =>
    expect(category).toHaveValue("")
  );

  expect(db.employees[0].category_id).toBeNull();
  expect(db.employees[0].monthly_salary).toBe(65000);
});
