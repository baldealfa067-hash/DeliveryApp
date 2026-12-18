import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import {RestaurantCashier} from "./RestaurantCashier";

const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc}}));
vi.mock("@/hooks/useRestaurantBusinessDay",()=>({useRestaurantBusinessDay:()=>"2026-12-18"}));
vi.mock("@/components/RestaurantCashierSettings",()=>({useRestaurantCashierSettings:()=>({isSuccess:true,data:{mode:"opening"}})}));
vi.mock("@/components/RestaurantCashierSessions",()=>({RestaurantCashierSessions:()=><p>legacy shift</p>}));
vi.mock("@/components/RestaurantSalesDay",()=>({RestaurantSalesDay:()=>null}));
vi.mock("@/components/RestaurantCashierQueue",()=>({RestaurantCashierHistory:()=>null}));
vi.mock("react-i18next",()=>({useTranslation:()=>({t:(key:string)=>key})}));
vi.mock("sonner",()=>({toast:{success:vi.fn(),error:vi.fn()}}));

const ak="68acd885-2cde-44c9-b174-2525a9091b7d";
let saved:null|Record<string,unknown>;
beforeEach(()=>{
 saved=null;rpc.mockReset().mockImplementation((name:string,args:Record<string,unknown>)=>{
  if(name==="get_restaurant_cashier_day"){
   const past=args.p_day==="2026-12-17";
   return {single:async()=>({data:{cash:past?1400:9000,orange:0,sale_count:past?2:4,counted_cash:past?1350:null,counted_orange:past?0:null,expected_cash:past?1400:null,expected_orange:past?0:null,expected_sales:past?2:null}})};
  }
  if(name==="get_ak_house_cashier_daily_closure") return Promise.resolve({data:saved?[saved]:[]});
  if(name==="close_ak_house_cashier_day"){
   saved={counted_cash:args.p_cash,counted_orange:args.p_orange,expected_cash:args.p_expected_cash,expected_orange:args.p_expected_orange,sale_count:args.p_expected_sales,closed_at:"2026-12-18T20:00:00Z"};
   return Promise.resolve({error:null});
  }
  throw new Error("Unexpected RPC: "+name);
 });
});
function setup(businessId=ak){
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<QueryClientProvider client={client}><RestaurantCashier businessId={businessId} userId="cashier" businessName="Fixture" /></QueryClientProvider>);
}
it("reuses the previous count but closes only the explicitly confirmed business date",async()=>{
 setup();
 expect(await screen.findByRole("button",{name:"cashierOpening.confirmDailyCount"})).toBeDisabled();
 fireEvent.change(screen.getByLabelText("cashier.day"),{target:{value:"2026-12-17"}});
 const close=await screen.findByRole("button",{name:"cashierOpening.confirmDayClose"});
 expect(close).toBeEnabled();
 expect(screen.getByDisplayValue("1350")).toBeEnabled();
 expect(screen.getByDisplayValue("0")).toBeEnabled();
 expect(rpc.mock.calls.some(([name])=>name.startsWith("close_"))).toBe(false);
 fireEvent.click(close);
 await screen.findByText("cashierOpening.dayClosed");
 expect(rpc.mock.calls.filter(([name])=>name.startsWith("close_"))).toEqual([
  ["close_ak_house_cashier_day",{p_business_id:ak,p_day:"2026-12-17",p_cash:1350,p_orange:0,p_expected_cash:1400,p_expected_orange:0,p_expected_sales:2}],
 ]);
 expect(screen.getByDisplayValue("1350")).toBeDisabled();
 expect(screen.queryByRole("button",{name:"cashierOpening.confirmDayClose"})).not.toBeInTheDocument();
 expect(rpc.mock.calls.some(([name])=>name==="close_restaurant_cashier_session")).toBe(false);
});
it("leaves the legacy opening-mode screen unchanged for every other restaurant",async()=>{
 setup("other");
 expect(await screen.findByText("legacy shift")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"cashierOpening.dailyHistory"}));
 await waitFor(()=>expect(rpc).toHaveBeenCalledWith("get_restaurant_cashier_day",expect.any(Object)));
 expect(screen.queryByRole("button",{name:"cashierOpening.confirmDayClose"})).not.toBeInTheDocument();
 expect(rpc.mock.calls.every(([name])=>!name.includes("ak_house"))).toBe(true);
});
