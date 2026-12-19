import { useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card,CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type PilotRow={fleet_id:string;name:string;route_count:number;driver_count:number;enabled:boolean};
const request=supabase.rpc.bind(supabase) as unknown as (
  name:string,params?:Record<string,unknown>,
)=>Promise<{data:unknown;error:{message:string}|null}>;
export function FleetOpsPilotAdmin(){
  const [confirm,setConfirm]=useState<PilotRow|null>(null);
  const client=useQueryClient();
  const rows=useQuery({queryKey:["fleet-ops-pilot-admin"],retry:false,queryFn:async()=>{
    const r=await request("list_fleet_ops_pilot_admin");
    if(r.error)throw new Error(r.error.message);
    return (r.data??[]) as PilotRow[];
  }});
  const update=useMutation({mutationFn:async(row:PilotRow)=>{
    const r=await request("set_fleet_ops_pilot_admin",{p_fleet:row.fleet_id,p_enabled:!row.enabled});
    if(r.error)throw new Error(r.error.message);
  },onSuccess:()=>{setConfirm(null);void client.invalidateQueries({queryKey:["fleet-ops-pilot-admin"]});},onError:(e:Error)=>toast.error(e.message)});
  if(!rows.data)return null;
  return <Card><CardContent className="space-y-3 p-4">
    <h2 className="font-semibold">Frota piloto · Recolher comida</h2>
    <p className="text-sm text-muted-foreground">Ativa só uma frota com motorista registado e preços por trajeto. Comissão de 3% nas entregas concluídas da frota participante.</p>
    {rows.data.map(row=><div key={row.fleet_id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
      <div><p>{row.name}</p><p className="text-xs text-muted-foreground">{row.driver_count} motoristas · {row.route_count} trajetos com preço</p></div>
      <Button type="button" variant="outline" disabled={!row.enabled&&(!row.route_count||!row.driver_count)} onClick={()=>setConfirm(row)}>
        {row.enabled?"Desativar recolhas":"Preparar ativação"}
      </Button>
    </div>)}
    {confirm&&<div role="group" aria-label="Confirmar alteração da frota" className="space-y-2 rounded border p-3">
      <p>{confirm.enabled?"Desativar novas recolhas":"Ativar recolhas e a comissão de 3%"} para {confirm.name}?</p>
      <div className="flex gap-2"><Button type="button" onClick={()=>update.mutate(confirm)} disabled={update.isPending}>Confirmar</Button>
        <Button type="button" variant="ghost" onClick={()=>setConfirm(null)} disabled={update.isPending}>Cancelar</Button></div>
    </div>}
  </CardContent></Card>;
}
