import {useEffect,useState} from "react";
import {useLocation,useNavigate} from "react-router-dom";
import {useAuth} from "@/hooks/useAuth";
import {claimPickup} from "@/hooks/useFleetPickup";
import {fleetClaimKey,isFleetClaimToken,pendingFleetClaim} from "@/lib/fleetPickupClaim";
import {Button} from "@/components/ui/button";

export default function FleetPickupClaimPage(){
  const location=useLocation(),navigate=useNavigate(),{user,loading}=useAuth();
  const [token,setToken]=useState<string|null>(()=>pendingFleetClaim());
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    const fragment=location.hash.slice(1);
    if(!fragment)return;
    if(isFleetClaimToken(fragment)){
      setToken(fragment);
      try{sessionStorage.setItem(fleetClaimKey,fragment);}catch{/* availability verified before login */}
    } else {setToken(null);try{sessionStorage.removeItem(fleetClaimKey);}catch{/* optional storage */}}
    navigate("/acompanhar-entrega",{replace:true});
  },[location.hash,navigate]);
  async function continueToDelivery(){
    if(!token||loading||busy)return;
    if(!user){
      if(!pendingFleetClaim()){setError("Não foi possível guardar o link para continuar. Entra no iTudoo e abre novamente o link da entrega.");return;}
      navigate("/login?voltar=entrega");return;
    }
    setBusy(true);setError("");
    try{
      const order=await claimPickup(token);
      try{sessionStorage.removeItem(fleetClaimKey);}catch{/* optional storage */}
      navigate("/pedido/"+order,{replace:true});
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir a entrega.");}
    finally{setBusy(false);}
  }
  return <main className="mx-auto max-w-lg p-5 space-y-3">
    <h1 className="text-xl font-bold">Acompanhar entrega</h1>
    <p>{token?"Usa a tua conta para acompanhar esta entrega e contactar o motorista quando aceitar.":"Abre o link privado enviado pela frota."}</p>
    {token&&<Button type="button" onClick={continueToDelivery} disabled={loading||busy}>
      {busy?"A abrir…":user?"Acompanhar na minha conta":"Entrar no iTudoo"}
    </Button>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </main>;
}
