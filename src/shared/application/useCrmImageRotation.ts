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
