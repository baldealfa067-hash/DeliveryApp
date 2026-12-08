import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantAiWhatsApp } from "@/components/RestaurantAiWhatsApp";
import i18n from "@/i18n";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("presents a local QR and mobile link, then lets the owner confirm the verified number", async () => {
  await i18n.changeLanguage("pt");
  vi.stubEnv("VITE_ITUDOO_AI_WHATSAPP_NUMBER", "15551234567");
  const client = new QueryClient();
  const code = "a".repeat(32);
  const expires_at = new Date(Date.now() + 600_000).toISOString();
  let status: { expires_at: string | null; pending_phone: string | null; linked_phone: string | null } = {
    expires_at: null, pending_phone: null, linked_phone: null,
  };
  rpc.mockImplementation(async (name: string) => {
    if (name === "itudoo_ai_start_whatsapp_pairing") {
      status = { ...status, expires_at };
      return { data: code, error: null };
    }
    if (name === "itudoo_ai_confirm_whatsapp_pairing") {
      status = { expires_at: null, pending_phone: null, linked_phone: "245955000000" };
      return { error: null };
    }
    return { data: [status], error: null };
  });
  try {
    render(<QueryClientProvider client={client}><RestaurantAiWhatsApp businessId="venue" /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Ligar WhatsApp" }));
    const generate = await screen.findByRole("button", { name: "Gerar ligação" });
    await waitFor(() => expect(generate).toBeEnabled());
    fireEvent.click(generate);
    const link = await screen.findByRole("link", { name: "Abrir WhatsApp" });
    expect(link).toHaveAttribute("href", `https://wa.me/15551234567?text=LIGAR%20${code}`);
    expect(screen.getByTitle("Aponta a câmara do telemóvel para o QR code.").parentElement?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(screen.queryByRole("button", { name: "Gerar ligação" })).not.toBeInTheDocument();
    status = { ...status, pending_phone: "245955000000" };
    await client.invalidateQueries({ queryKey: ["itudoo-ai-whatsapp", "venue"] });
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("itudoo_ai_confirm_whatsapp_pairing", {
      p_business_id: "venue", p_expected_phone: "245955000000",
    }));
    expect(await screen.findByText("O teu número foi confirmado.")).toBeVisible();
  } finally {
    vi.unstubAllEnvs();
  }
});
