// Entrega dos áudios do catálogo e sincronização das prévias, chamadas pela ponte do agente só depois da
// assinatura Ed25519, da barreira anti-repetição e da admissão do agente. O agente nunca informa áudios:
// a escolha vem do banco, sempre filtrada pela empresa do próprio agente.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.3";

type Job = Record<string, unknown>;
type Version = { id: string; sha256: string; duration_seconds: number; size_bytes: number };
type Selection = { target_id: string; role: string; version_id: string };

const sha = /^[a-f0-9]{64}$/;
const previewKey = /^(periodic|wait|standard)_(feminino|masculino)$/;
const defaultKey = /^(busy|periodic|timeout)_(feminino|masculino)$/;

// Devolve os trabalhos com `audio` por função. Um agente sem suporte não recebe (e não confirma) um
// trabalho com áudio do catálogo: ele fica pendente até a VPS ser atualizada.
export async function attachCatalogAudio<T>(admin: SupabaseClient, org: string, kind: "queue" | "flow",
  jobs: T[], idOf: (job: T) => string, supported: boolean): Promise<(T & { audio?: unknown })[]> {
  if (!jobs.length) return jobs as (T & { audio?: unknown })[];
  const found = await admin.from("pbx_audio_selections").select("target_id,role,version_id")
    .eq("organization_id", org).eq("target_kind", kind).in("target_id", jobs.map(idOf));
  // Sem a tabela ou sem resposta: agente antigo segue como sempre; o novo espera, para não perder escolhas.
  if (found.error) return supported ? [] : jobs as (T & { audio?: unknown })[];
  const rows = (found.data || []) as Selection[];
  if (!supported) return jobs.filter((job) => !rows.some((row) => row.target_id === idOf(job))) as (T & { audio?: unknown })[];
  const versions = new Map<string, Version & { url: string }>();
  if (rows.length) {
    const list = await admin.from("pbx_catalog_audio_versions").select("id,sha256,duration_seconds,size_bytes")
      .in("id", [...new Set(rows.map((row) => row.version_id))]);
    if (list.error) return [];
    for (const version of (list.data || []) as Version[]) {
      if (!sha.test(version.sha256)) continue;
      const signed = await admin.storage.from("pbx-audio-catalog").createSignedUrl(version.sha256 + ".wav", 120);
      if (signed.error || !signed.data?.signedUrl) continue;
      versions.set(version.id, { ...version, duration_seconds: Number(version.duration_seconds), url: signed.data.signedUrl });
    }
  }
  const result: (T & { audio?: unknown })[] = [];
  for (const job of jobs) {
    const own = rows.filter((row) => row.target_id === idOf(job));
    if (own.some((row) => !versions.has(row.version_id))) continue; // arquivo indisponível: fica pendente
    result.push({ ...(job as Job), audio: Object.fromEntries(own.map((row) => [row.role, versions.get(row.version_id)])) } as T & { audio?: unknown });
  }
  return result;
}

// O agente declara o que cada prévia deveria ser; a ponte responde quais arquivos ainda precisam subir.
// Empresas que usam o aviso padrão só registram a marca "standard", sem duplicar o arquivo.
export async function syncPreviews(admin: SupabaseClient, org: string, isPlatform: boolean, value: unknown): Promise<string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const items = Object.entries(value as Record<string, unknown>).slice(0, 8);
  const current = await admin.from("pbx_preview_publications").select("notice,voice,source,sha256").eq("organization_id", org);
  if (current.error) return [];
  const publish: string[] = [];
  for (const [key, raw] of items) {
    const match = previewKey.exec(key);
    const item = raw as { source?: unknown; sha?: unknown } | null;
    if (!match || !item || typeof item.sha !== "string" || !sha.test(item.sha)) continue;
    const [, notice, voice] = match;
    if (notice === "standard" && !isPlatform) continue;
    const row = (current.data || []).find((entry) => entry.notice === notice && entry.voice === voice);
    if (item.source === "standard" && notice !== "standard") {
      if (row?.source === "standard" && row.sha256 === item.sha) continue;
      await admin.from("pbx_preview_publications").upsert({ organization_id: org, notice, voice, source: "standard", sha256: item.sha,
        updated_at: new Date().toISOString() }, { onConflict: "organization_id,notice,voice" });
    } else if (row?.sha256 !== item.sha || row.source !== "custom") publish.push(key);
  }
  return publish;
}

// Avisos padrão da empresa. O agente informa o que usa hoje por função e voz; a ponte devolve o que o
// catálogo publicou de diferente e o que ainda não foi importado do pacote local. `stale` segura a
// reaplicação das filas até o agente ter o aviso vigente, para nenhuma fila ser confirmada com o antigo.
export async function syncDefaults(admin: SupabaseClient, org: string, isPlatform: boolean, value: unknown):
  Promise<{ send: Record<string, unknown>; publish: string[]; stale: boolean }> {
  const held = { send: {}, publish: [] as string[], stale: true };
  if (!value || typeof value !== "object" || Array.isArray(value)) return held;
  const reported = value as Record<string, { sha?: unknown; origin?: unknown } | null>;
  const found = await admin.from("pbx_audio_org_defaults").select("role,voice,version_id").eq("organization_id", org);
  if (found.error) return held;
  const rows = (found.data || []) as { role: string; voice: string; version_id: string }[];
  const send: Record<string, unknown> = {};
  let stale = false;
  if (rows.length) {
    const list = await admin.from("pbx_catalog_audio_versions").select("id,sha256,duration_seconds,size_bytes")
      .in("id", [...new Set(rows.map((row) => row.version_id))]);
    if (list.error) return held;
    for (const row of rows) {
      const key = row.role + "_" + row.voice;
      const version = ((list.data || []) as Version[]).find((entry) => entry.id === row.version_id);
      if (!defaultKey.test(key) || !version || !sha.test(version.sha256)) { stale = true; continue; }
      if (reported[key]?.origin === "catalog" && reported[key]?.sha === version.sha256) continue;
      stale = true;
      const signed = await admin.storage.from("pbx-audio-catalog").createSignedUrl(version.sha256 + ".wav", 120);
      if (signed.error || !signed.data?.signedUrl) continue;
      send[key] = { sha256: version.sha256, size_bytes: version.size_bytes, url: signed.data.signedUrl };
    }
  }
  const known = new Set(rows.map((row) => row.role + "_" + row.voice));
  const publish = !isPlatform ? [] : Object.keys(reported).slice(0, 6)
    .filter((key) => defaultKey.test(key) && !known.has(key) && reported[key]?.origin === "local");
  return { send, publish, stale };
}
