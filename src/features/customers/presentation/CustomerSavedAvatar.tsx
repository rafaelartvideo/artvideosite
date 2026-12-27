import { useState } from "react";
import { ContactPhotoPreview } from "@/shared/ui/admin/ContactPhotoPreview";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

/** Read only a saved profile photo for an authorized, existing customer. No provider calls. */
export function CustomerSavedAvatar({organizationId,customerId,name}:{organizationId?:string|null;customerId?:string|null;name:string}){
 const {activeOrganizationId,user,hasPermission}=useAuth();
 const enabled=!!organizationId&&!!customerId&&!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const [failed,setFailed]=useState<string|null>(null);
 const q=useQuery({queryKey:["crm-saved-customer-avatar",organizationId,user?.id,customerId],enabled,staleTime:5*60_000,refetchInterval:5*60_000,gcTime:15*60_000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.functions.invoke<{success:boolean;photos:Record<string,string>}>("union-crm-customer-avatars",{body:{organization_id:organizationId,customer_ids:[customerId]}});
  if(error||!data?.success)throw Error("Foto indisponível");
  return data.photos[customerId!]||null;
 }});
 const url=enabled?q.data:null;
 const initials=name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]?.toUpperCase()).join("")||"?";
 return <ContactPhotoPreview url={url&&failed!==url?url:null} name={name||"Cliente"} className="inline-flex size-9 shrink-0"><span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-xs font-bold text-foreground">{url&&failed!==url?<img src={url} alt="" className="size-full object-cover" loading="lazy" decoding="async" onError={()=>setFailed(url)}/>:initials}</span></ContactPhotoPreview>;
}
