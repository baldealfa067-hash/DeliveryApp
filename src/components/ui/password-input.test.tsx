import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PasswordInput } from "./password-input";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it("shows and hides each secret independently without submitting the form", () => {
  const submit = vi.fn();
  render(
    <form onSubmit={submit}>
      <PasswordInput aria-label="First PIN" defaultValue="0123" inputMode="numeric" />
      <PasswordInput aria-label="Confirm PIN" defaultValue="0123" inputMode="numeric" />
    </form>,
  );
  const pin = screen.getByLabelText("First PIN");
  const confirmation = screen.getByLabelText("Confirm PIN");
  expect(pin).toHaveAttribute("type", "password");

  fireEvent.click(screen.getAllByRole("button", { name: "auth.showSecret" })[0]);
  expect(pin).toHaveAttribute("type", "text");
  expect(pin).toHaveAttribute("inputmode", "numeric");
  expect(confirmation).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByRole("button", { name: "auth.hideSecret" }));
  expect(pin).toHaveAttribute("type", "password");
  expect(pin).toHaveValue("0123");
  expect(submit).not.toHaveBeenCalled();
});
