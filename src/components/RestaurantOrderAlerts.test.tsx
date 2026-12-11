import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantOrderAlerts } from "./RestaurantOrderAlerts";

const { query, showToast, testNotification } = vi.hoisted(() => ({
  query: vi.fn(), showToast: vi.fn(), testNotification: vi.fn(),
}));
vi.mock("@/lib/push", () => ({ showTestNotification: testNotification }));
vi.mock("@/hooks/useOrders", () => ({ useBusinessOrders: query }));
vi.mock("@/hooks/useRestaurantOrderSound", () => ({
  useRestaurantOrderSound: () => ({ data: null }),
}));
vi.mock("sonner", () => ({ toast: { info: showToast } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: { number: number }) => values ? `${key} ${values.number}` : key }),
}));

it("alerts for new online and manual orders without alerting for the initial history", async () => {
  const openOrders = vi.fn();
  query.mockReturnValue({ data: [{ id: "old", order_number: 1 }] });
  const { rerender } = render(<RestaurantOrderAlerts businessId="restaurant" onView={openOrders} />);
  expect(showToast).not.toHaveBeenCalled();

  const orders = [
    { id: "manual", order_number: 3, source: "manual" },
    { id: "online", order_number: 2, source: "app" },
    { id: "old", order_number: 1 },
  ];
  query.mockReturnValue({ data: orders });
  rerender(<RestaurantOrderAlerts businessId="restaurant" onView={openOrders} />);
  await waitFor(() => expect(showToast).toHaveBeenCalledTimes(2));
  expect(showToast.mock.calls.map(([message]) => message)).toEqual([
    "restaurantOrderAlert.manual 3", "restaurantOrderAlert.online 2",
  ]);
  showToast.mock.calls[0][1].action.onClick();
  expect(openOrders).toHaveBeenCalledOnce();

  query.mockReturnValue({ data: orders.map((order) => ({ ...order, status: "pronto" })) });
  rerender(<RestaurantOrderAlerts businessId="restaurant" onView={openOrders} />);
  expect(showToast).toHaveBeenCalledTimes(2);
});

it("keeps visual alerts available if the device does not support sound", async () => {
  query.mockReturnValue({ data: [] });
  render(<RestaurantOrderAlerts businessId="restaurant" onView={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "restaurantOrderAlert.enable" }));
  await waitFor(() => expect(showToast).toHaveBeenCalledWith("restaurantOrderAlert.unavailable"));
});

it("explains when the device blocks test notifications", async () => {
  query.mockReturnValue({ data: [] });
  testNotification.mockResolvedValueOnce("denied");
  render(<RestaurantOrderAlerts businessId="restaurant" onView={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "restaurantOrderAlert.test" }));
  await waitFor(() => expect(showToast).toHaveBeenCalledWith("restaurantOrderAlert.test_denied"));
  expect(testNotification).toHaveBeenCalledWith("restaurantOrderAlert.testTitle", "restaurantOrderAlert.testBody");
});
