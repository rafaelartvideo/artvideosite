// Reserva de disco da VPS para gravações (somente administração da Union; o banco confere).
import { supabase } from "@/lib/supabase";

import type { VpsReconcile } from "../domain/central-status";

export type VpsStorage = { id: string; recording_min_free_bytes: number; reconcile?: VpsReconcile | null; reconcile_at?: string | null };

export async function fetchVpsStorage() {
  const { data, error } = await supabase.rpc("pbx_vps_storage_settings", {});
  return error ? { data: null, error: "Não foi possível consultar a reserva de disco." } : { data: data as VpsStorage[], error: null };
}
export async function setVpsStorageReserve(vps: string, bytes: number) {
  const { error } = await supabase.rpc("pbx_set_vps_storage_reserve", { p_vps: vps, p_bytes: bytes });
  if (!error) return null;
  return error.code === "23514" || error.code === "42501" ? error.message : "Não foi possível salvar a reserva de disco.";
}
