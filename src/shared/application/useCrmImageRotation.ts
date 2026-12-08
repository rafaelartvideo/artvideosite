import type { CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

export function useCrmMediaRotation(mediaId?: string | null) {
  const { activeOrganizationId } = useAuth();
  const client = useQueryClient();
  const organizationId = activeOrganizationId || "";
  const key = ["crm-image-rotation", organizationId, mediaId || ""];
  const query = useQuery({
    queryKey: key, enabled: Boolean(organizationId && mediaId), staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_crm_media_rotation_v1", {
        p_organization_id: organizationId, p_media_id: mediaId!,
      });
      if (error) throw error;
      return (data || { degrees: 0, can_save: false }) as { degrees: number; can_save: boolean };
    },
  });
  const save = async (degrees: number) => {
    if (!mediaId || !organizationId || !query.data?.can_save) throw Error("Sem permissão para salvar a rotação.");
    await saveCrmImageRotation(organizationId, degrees, { mediaId });
    client.setQueryData(key, { ...query.data, degrees });
    void client.invalidateQueries({ queryKey: ["finance"] });
  };
  return { degrees: query.data?.degrees || 0, canSave: Boolean(query.data?.can_save), save };
}

export async function saveCrmImageRotation(organizationId: string, degrees: number, target: { mediaId?: string; attachmentId?: string }) {
  const { error } = await supabase.rpc("save_crm_image_rotation_v1", {
    p_organization_id: organizationId, p_media_id: target.mediaId || null,
    p_attachment_id: target.attachmentId || null, p_degrees: degrees,
  });
  if (error) throw error;
}

/** Fixed preview area; quarter-turns swap available width and height. */
export function rotatedThumbnailStyle(degrees: number): CSSProperties {
  const sideways = degrees === 90 || degrees === 270;
  return { position:"absolute",maxWidth:"none",maxHeight:"none",left:"50%",top:"50%",width:sideways?"100cqh":"100%",height:sideways?"100cqw":"100%",transform:`translate(-50%, -50%) rotate(${degrees}deg)` };
}

export type CrmStorageImage = {bucket:"logistics-evidence"|"logistics-vehicle-files"|"quote-images";path:string};
export function useCrmStorageRotations(bucket:CrmStorageImage["bucket"]|undefined,paths:readonly string[]){
  const {activeOrganizationId,hasPermission}=useAuth();
  const org=activeOrganizationId||"";
  const client=useQueryClient();
  const eligible=[...new Set(paths.filter(p=>p.startsWith(bucket==="quote-images"?"quotes/"+org+"/":org+"/")&&/\.(jpg|jpeg|png|webp)$/i.test(p)&&!p.split("/").pop()?.startsWith("signature-")))].sort();
  const prefix=["crm-storage-image-rotation",org,bucket];
  const key=[...prefix,eligible];
  const query=useQuery({queryKey:key,enabled:Boolean(org&&bucket&&eligible.length),staleTime:60000,retry:false,queryFn:async()=>{
    const {data,error}=await supabase.from("crm_storage_image_rotations").select("storage_path,rotation_degrees").eq("organization_id",org).eq("bucket_id",bucket!).in("storage_path",eligible);
    if(error)throw error;
    return Object.fromEntries((data||[]).map(row=>[row.storage_path,Number(row.rotation_degrees)])) as Record<string,number>;
  }});
  const canSave=Boolean(bucket&&org&&query.isSuccess&&(bucket==="quote-images"?(hasPermission("quotes.edit")||hasPermission("quotes.update")):hasPermission("field_tracking.manage")));
  const save=async(path:string,degrees:number)=>{
    if(!canSave||!eligible.includes(path)||![0,90,180,270].includes(degrees))throw Error("Sem permissão para salvar rotação.");
    const {error}=await supabase.from("crm_storage_image_rotations").upsert({organization_id:org,bucket_id:bucket,storage_path:path,rotation_degrees:degrees},{onConflict:"organization_id,bucket_id,storage_path"});
    if(error)throw error;
    client.setQueriesData<Record<string,number>>({queryKey:prefix},old=>old?{...old,[path]:degrees}:old);
    void client.invalidateQueries({queryKey:prefix});
  };
  return {degrees:query.data||{},canSave,save};
}
export function useCrmStorageRotation(image?:CrmStorageImage){
  const state=useCrmStorageRotations(image?.bucket,image?[image.path]:[]);
  return {degrees:image?state.degrees[image.path]||0:0,canSave:state.canSave,save:(degrees:number)=>state.save(image!.path,degrees)};
}

/** Read rotations in one scoped request, only when the operator exports images. */
export async function readCrmMediaRotations(organizationId:string,mediaIds:readonly string[]):Promise<Record<string,number>>{
 const ids=[...new Set(mediaIds.filter(Boolean))];
 if(!organizationId||!ids.length)return {};
 const {data,error}=await supabase.from("media").select("id,rotation_degrees").eq("organization_id",organizationId).in("id",ids);
 if(error)throw error;
 return Object.fromEntries((data||[]).map(row=>[row.id,Number(row.rotation_degrees||0)]));
}
