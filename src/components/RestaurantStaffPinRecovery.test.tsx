import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { RestaurantStaffPinRecovery } from "./RestaurantStaffPinRecovery";

const { getSession, listFactors, challengeAndVerify, invoke, enroll, unenroll } = vi.hoisted(() => ({
  getSession: vi.fn(), listFactors: vi.fn(), challengeAndVerify: vi.fn(), invoke: vi.fn(), enroll: vi.fn(), unenroll: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession, mfa: { listFactors, challengeAndVerify, enroll, unenroll } }, functions: { invoke } },
}));

const open = () => {
  render(<MemoryRouter><RestaurantStaffPinRecovery businessId="b1" memberId="m1" memberName="Funcionário" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: i18n.t("staffPinRecovery.title") }));
};

describe("RestaurantStaffPinRecovery", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await i18n.changeLanguage("pt");
  });
  it("asks for a new sign-in before accepting an old owner session", async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: "old-session" } } });
    open();
    expect(await screen.findByRole("button", { name: i18n.t("staffPinRecovery.signInAgain") })).toBeVisible();
    expect(listFactors).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
  it("uses the freshly verified token and displays the returned PIN only in the dialog", async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = btoa(JSON.stringify({ amr: [{ method: "password", timestamp: now }] }));
    getSession.mockResolvedValue({ data: { session: { access_token: `fixture.${payload}.signature` } } });
    listFactors.mockResolvedValue({ data: { totp: [{ id: "factor1", status: "verified" }] }, error: null });
    challengeAndVerify.mockResolvedValue({ data: { access_token: "recent-mfa-session" }, error: null });
    invoke.mockResolvedValue({ data: { pin: "450192" }, error: null });

    open();
    const input = await screen.findByRole("textbox", { name: i18n.t("staffPinRecovery.authenticatorCode") });
    fireEvent.change(input, { target: { value: "127073" } });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("staffPinRecovery.generate") }));
    expect(await screen.findByText("450192")).toBeVisible();
    expect(invoke).toHaveBeenCalledWith("restaurant-reset-staff-pin", {
      headers: { Authorization: "Bearer recent-mfa-session" }, body: { businessId: "b1", memberId: "m1" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: i18n.t("common.close") })[0]);
    expect(screen.queryByText("450192")).not.toBeInTheDocument();
  });
  it("offers first-time authenticator setup and discards an unverified factor on close", async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = btoa(JSON.stringify({ amr: [{ method: "password", timestamp: now }] }));
    getSession.mockResolvedValue({ data: { session: { access_token: `fixture.${payload}.signature` } } });
    listFactors.mockResolvedValue({ data: { totp: [] }, error: null });
    enroll.mockResolvedValue({ data: {
      id: "new-factor", totp: { qr_code: "data:image/png;base64,AAAA", secret: "TEST-SETUP-KEY" },
    }, error: null });
    unenroll.mockResolvedValue({ error: null });
    open();
    fireEvent.click(await screen.findByRole("button", { name: i18n.t("staffPinRecovery.enrol") }));
    expect(await screen.findByRole("img", { name: i18n.t("staffPinRecovery.qr") })).toBeVisible();
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(unenroll).toHaveBeenCalledWith({ factorId: "new-factor" });
    expect(screen.queryByText("TEST-SETUP-KEY")).not.toBeInTheDocument();
  });

  it("confirms a payment change without invoking staff PIN recovery", async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = btoa(JSON.stringify({ amr: [{ method: "password", timestamp: now }] }));
    getSession.mockResolvedValue({ data: { session: { access_token: `fixture.${payload}.signature` } } });
    listFactors.mockResolvedValue({ data: { totp: [{ id: "factor1", status: "verified" }] }, error: null });
    challengeAndVerify.mockResolvedValue({ data: { access_token: "recent-mfa-session" }, error: null });
    const confirm = vi.fn().mockResolvedValue(true);
    const close = vi.fn();
    render(<MemoryRouter><RestaurantStaffPinRecovery businessId="b1" sensitiveAction={{ confirm, close }} /></MemoryRouter>);
    const input = await screen.findByRole("textbox", { name: i18n.t("staffPinRecovery.authenticatorCode") });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "127073" } });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("paymentChange.confirm") }));
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

});
