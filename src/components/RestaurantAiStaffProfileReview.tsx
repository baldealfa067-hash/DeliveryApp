import {useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {supabase} from "@/integrations/supabase/client";
import type {AiLanguage} from "@/lib/itudoo-ai-pilot-locale";
import {checkedStaffProfile,initialStaffProfile,type StaffCategory,type StaffProfileCommand,type StaffProfileDraft,type StaffProfileProposal} from "@/lib/itudoo-ai-staff-profile";

const words={
 pt:{title:"Rever novo perfil salarial",help:"Cria apenas um perfil na folha salarial. Não cria conta, acesso ou PIN e não regista nenhum pagamento.",name:"Nome",start:"Data de início",salary:"Salário mensal (FCFA)",first:"Salário do primeiro mês (FCFA)",category:"Categoria salarial",none:"Sem categoria",select:"Seleciona uma categoria",confirm:"Confirmar perfil salarial",discard:"Descartar prévia",saving:"A confirmar…",saved:"Perfil salarial criado",duplicate:"Já existe um perfil com esse nome. Confere a folha salarial; nenhum perfil foi criado.",retry:"Não foi possível confirmar o resultado. Podes repetir a mesma confirmação sem criar outro perfil.",load:"A carregar categorias…",failed:"Não foi possível carregar as categorias",retryRead:"Tentar carregar novamente"},
 fr:{title:"Vérifier le nouveau profil de paie",help:"Crée seulement un profil de paie. Aucun compte, accès, code PIN ou paiement ne sera créé.",name:"Nom",start:"Date de début",salary:"Salaire mensuel (FCFA)",first:"Salaire du premier mois (FCFA)",category:"Catégorie de paie",none:"Sans catégorie",select:"Choisir une catégorie",confirm:"Confirmer le profil de paie",discard:"Écarter l’aperçu",saving:"Confirmation…",saved:"Profil de paie créé",duplicate:"Un profil porte déjà ce nom. Vérifie la liste de paie ; aucun profil n’a été créé.",retry:"Résultat non confirmé. Réessaie la même confirmation sans créer un autre profil.",load:"Chargement des catégories…",failed:"Impossible de charger les catégories",retryRead:"Réessayer le chargement"},
 en:{title:"Review new payroll profile",help:"Creates a payroll record only. No account, access, PIN, or payment is created.",name:"Name",start:"Start date",salary:"Monthly salary (FCFA)",first:"First-month salary (FCFA)",category:"Payroll category",none:"No category",select:"Choose a category",confirm:"Confirm payroll profile",discard:"Discard preview",saving:"Confirming…",saved:"Payroll profile created",duplicate:"A payroll profile with that name already exists. Check the payroll list; no profile was created.",retry:"The result could not be confirmed. Retry the same confirmation to avoid a duplicate.",load:"Loading categories…",failed:"Categories could not be loaded",retryRead:"Retry loading"},
} as const;
type StaffResult={status:"duplicate_name"}|{status:"created";id:string};
const createStaff=supabase.rpc.bind(supabase) as unknown as
  (name:"itudoo_ai_create_staff_profile",command:StaffProfileCommand)=>Promise<{data:StaffResult|null;error:unknown}>;

type Props={onDiscard?:()=>void;businessId:string;language:AiLanguage;proposal:StaffProfileProposal};
export function RestaurantAiStaffProfileReview(props:Props){
 const {businessId,language}=props,t=words[language];
 const categories=useQuery({
  queryKey:["restaurant-employee-categories",businessId],
  queryFn:async()=>{
   const {data,error}=await supabase.from("restaurant_employee_categories").select("*").eq("business_id",businessId).order("name");
   if(error)throw error;
   return data??[];
  },
 });
 if(categories.isError)return <p role="alert">{t.failed}{" "}<Button type="button" variant="ghost" onClick={()=>void categories.refetch()}>{t.retryRead}</Button></p>;
 if(!categories.isSuccess)return <p role="status">{t.load}</p>;
 return <StaffProfileForm {...props} categories={categories.data}/>;
}

function StaffProfileForm({businessId,language,proposal,categories,onDiscard}:Props&{categories:StaffCategory[]}){
 const qc=useQueryClient(),t=words[language];
 const [draft,setDraft]=useState(()=>initialStaffProfile(proposal,categories));
 const [status,setStatus]=useState<"review"|"saving"|"uncertain"|"duplicate"|"saved"|"discarded">("review");
 const command=useRef<StaffProfileCommand>();
 const running=useRef(false);
 const check=checkedStaffProfile(draft,categories);
 const update=(key:keyof StaffProfileDraft,value:string)=>{setDraft(previous=>({...previous,[key]:value}));setStatus("review");};
 const confirm=async()=>{
  if(running.current||(!command.current&&"error" in check)||(status!=="review"&&status!=="duplicate"&&status!=="uncertain"))return;
  running.current=true;setStatus("saving");
  try{
   if(!command.current&&"fields" in check){
    command.current={p_business_id:businessId,p_request_id:crypto.randomUUID(),p_confirmed:true,...check.fields};
   }
   if(!command.current)throw new Error("missing_staff_profile");
   const {error,data}=await createStaff("itudoo_ai_create_staff_profile",command.current);
   if(error)throw error;
   if(data?.status==="duplicate_name"){command.current=undefined;setStatus("duplicate");return;}
   if(data?.status!=="created"||data.id!==command.current.p_request_id)throw new Error("staff_profile_unconfirmed");
   setStatus("saved");
   for(const key of ["restaurant-employees","restaurant-payroll","restaurant-staff-payroll"])void qc.invalidateQueries({queryKey:[key,businessId]});
  }catch{setStatus("uncertain");}finally{running.current=false;}
 };
 if(status==="discarded")return null;
 if(status==="saved")return <p role="status">{t.saved} · {command.current?.p_name}</p>;
 const editable=status==="review"||status==="duplicate";
 return <form aria-label={t.title} className="grid gap-3 rounded-xl border border-orange-200 p-3" onSubmit={e=>{e.preventDefault();void confirm();}}>
  <h3 className="font-semibold">{t.title}</h3><p>{t.help}</p>
  <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
   <label>{t.name}<Input required maxLength={120} value={draft.name} onChange={e=>update("name",e.target.value)}/></label>
   <label>{t.start}<Input type="date" required min="1900-01-01" max="9998-12-31" value={draft.startDate} onChange={e=>update("startDate",e.target.value)}/></label>
   <label>{t.salary}<Input type="number" required min="1" max="9999999999999" step="1" value={draft.monthlySalary} onChange={e=>update("monthlySalary",e.target.value)}/></label>
   <label>{t.first}<Input type="number" required min="0" max="9999999999999" step="1" value={draft.firstMonthSalary} onChange={e=>update("firstMonthSalary",e.target.value)}/></label>
   <label>{t.category}<select value={draft.categoryId} onChange={e=>update("categoryId",e.target.value)}>
    {draft.categoryId==="unresolved"&&<option value="unresolved" disabled>{t.select}{proposal.categoryName?" · "+proposal.categoryName:""}</option>}
    <option value="">{t.none}</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
   </select></label>
  </fieldset>
  {status==="duplicate"&&<p role="alert">{t.duplicate}</p>}
  {status==="uncertain"&&<p role="alert">{t.retry}</p>}
  <Button type="submit" disabled={status==="saving"||(!command.current&&"error" in check)}>{status==="saving"?t.saving:t.confirm}</Button>
  {editable&&<Button type="button" variant="ghost" onClick={()=>{onDiscard?.();setStatus("discarded")}}>{t.discard}</Button>}
 </form>;
}
