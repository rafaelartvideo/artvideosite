import { createClient } from "npm:@supabase/supabase-js@2.112.3";

// Ponte do provisionador central da VPS. Segue o mesmo modelo da ponte dos agentes por empresa:
//  * a VPS inicia toda a comunicação (nenhuma porta administrativa aberta);
//  * cada requisição é assinada com Ed25519 (carimbo de tempo + sequência monotônica);
//  * a sequência é consumida atomicamente antes de qualquer ação (proteção contra replay);
//  * o conjunto de ações é fechado e todo parâmetro é validado aqui e no banco.
// Nenhuma resposta carrega segredo: a chave privada nunca sai da VPS.

const respond = (data: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const keyShape = /^[A-Za-z0-9+/]{43}=$/;
const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : null);
const sha256Hex = async (value: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");

async function verify(publicKey: string, signature: string, message: string) {
  try {
    const key = await crypto.subtle.importKey("raw", decode(publicKey) as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, decode(signature) as BufferSource, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

// Somente números finitos e conhecidos: métricas nunca viram canal para texto livre.
function cleanMetrics(value: unknown) {
  const allowed = ["cpu_percent", "load1", "mem_total_mb", "mem_used_mb", "disk_total_gb", "disk_used_gb", "disk_free_gb", "spool_gb", "cache_gb", "backups_gb", "audio_mb", "audio_saved_mb",
    "uptime_s", "active_calls", "agents_running"];
  const result: Record<string, number> = {};
  if (!isRecord(value)) return result;
  for (const name of allowed) {
    const item = value[name];
    if (typeof item === "number" && Number.isFinite(item) && item >= 0 && item < 1e12) result[name] = Math.round(item * 100) / 100;
  }
  return result;
}

function cleanObserved(value: unknown) {
  if (!Array.isArray(value)) return [];
  const result: { organization_id: string; service: string }[] = [];
  for (const item of value.slice(0, 200)) {
    if (!isRecord(item) || typeof item.organization_id !== "string" || !uuid.test(item.organization_id)) continue;
    if (!["active", "inactive", "missing"].includes(String(item.service))) continue;
    result.push({ organization_id: item.organization_id.toLowerCase(), service: String(item.service) });
  }
  return result;
}

// Versão efetivamente instalada na VPS: só formatos fechados, nunca texto livre.
function cleanRelease(value: unknown) {
  if (!isRecord(value) || typeof value.version !== "string" || typeof value.digest !== "string") return null;
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(value.version) || !/^[a-f0-9]{64}$/.test(value.digest)) return null;
  const drift = (Array.isArray(value.drift) ? value.drift : []).filter((name): name is string =>
    typeof name === "string" && /^[A-Za-z0-9_@.-]{1,60}$/.test(name)).slice(0, 80);
  return { version: value.version, digest: value.digest, drift };
}

// Conferência dos arquivos gerenciados: classes fechadas e nomes de arquivo; o detalhe fica no log da VPS.
function cleanReconcile(value: unknown) {
  if (!isRecord(value) || !Number.isSafeInteger(value.checked_at) || !Array.isArray(value.profiles)) return null;
  const profiles = value.profiles.slice(0, 100).flatMap((item) => {
    if (!isRecord(item) || !(item.profile === "legacy" || typeof item.profile === "string" && uuid.test(item.profile))) return [];
    if (!["ok", "waiting", "repaired", "attention"].includes(String(item.status))) return [];
    const items = (Array.isArray(item.items) ? item.items : []).slice(0, 12).flatMap((entry) =>
      isRecord(entry) && ["known_format", "missing", "unknown_change", "runtime"].includes(String(entry.class))
        ? [{ class: String(entry.class), file: typeof entry.file === "string" && /^[A-Za-z0-9_@.-]{1,80}$/.test(entry.file) ? entry.file : null }] : []);
    const repaired = (Array.isArray(item.repaired) ? item.repaired : []).filter((rule): rule is string =>
      typeof rule === "string" && /^[a-z0-9-]{1,60}$/.test(rule)).slice(0, 12);
    return [{ profile: item.profile, status: String(item.status), items, repaired }];
  });
  return { checked_at: value.checked_at as number, profiles };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return respond({ error: "Método não permitido" }, 405);
  if ((request.headers.get("content-type") || "").split(";")[0] !== "application/json") return respond({ error: "Content-Type inválido" }, 415);
  if (Number(request.headers.get("content-length") || "0") > 64000) return respond({ error: "Tamanho inválido" }, 413);
  const raw = await request.text();
  if (raw.length > 64000) return respond({ error: "Tamanho inválido" }, 413);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return respond({ error: "Ponte não configurada" }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const time = request.headers.get("X-Pbx-Time") || "";
  const seqRaw = request.headers.get("X-Pbx-Sequence") || "";
  const signature = request.headers.get("X-Pbx-Signature") || "";
  const seq = Number(seqRaw);
  if (!/^[0-9]{13}$/.test(time) || Math.abs(Date.now() - Number(time)) > 120000 || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) {
    return respond({ error: "Identificação inválida" }, 401);
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) throw Error();
    body = parsed;
  } catch {
    return respond({ error: "JSON inválido" }, 400);
  }

  try {
    // Cadastro inicial: o token de uso único é o segredo; a assinatura prova a posse da chave privada.
    if (body.action === "enroll") {
      const publicKey = String(body.public_key || "");
      const token = String(body.token || "");
      if (seqRaw !== "0" || !keyShape.test(publicKey) || !/^uwpv1_[a-f0-9]{64}$/.test(token)) return respond({ error: "Cadastro inválido" }, 400);
      if (!(await verify(publicKey, signature, time + "\n0\n" + raw))) return respond({ error: "Assinatura inválida" }, 401);
      const { data, error } = await admin.rpc("pbx_vps_enroll", {
        p_token_hash: await sha256Hex(token), p_public_key: publicKey, p_agent_version: text(body.agent_version, 40),
      });
      if (error || !data) return respond({ error: "Token inválido ou expirado" }, 403);
      return respond({ accepted: true, vps_id: data });
    }

    const id = request.headers.get("X-Pbx-Vps") || "";
    if (!uuid.test(id) || !/^[1-9][0-9]{0,13}$/.test(seqRaw) || !Number.isSafeInteger(seq)) return respond({ error: "Identificação inválida" }, 401);
    const { data: vps, error: lookupError } = await admin.from("pbx_vps_hosts")
      .select("id,public_key,next_public_key,enabled,revoked_at,last_sequence").eq("id", id).maybeSingle();
    if (lookupError || !vps?.enabled || vps.revoked_at || !vps.public_key || seq <= Number(vps.last_sequence)) {
      return respond({ error: "VPS não autorizada" }, 401);
    }
    const message = time + "\n" + seqRaw + "\n" + raw;
    let usedNext = false;
    let valid = await verify(vps.public_key, signature, message);
    if (!valid && vps.next_public_key) {
      valid = await verify(vps.next_public_key, signature, message);
      usedNext = valid;
    }
    if (!valid) return respond({ error: "Assinatura inválida" }, 401);
    // Barreira de replay: a sequência só avança uma vez; a chave nova é promovida na mesma operação.
    const advance: Record<string, unknown> = { last_sequence: seq };
    if (usedNext) { advance.public_key = vps.next_public_key; advance.next_public_key = null; }
    const { data: advanced, error: advanceError } = await admin.from("pbx_vps_hosts").update(advance)
      .eq("id", id).eq("enabled", true).is("revoked_at", null).lt("last_sequence", seq).select("id").maybeSingle();
    if (advanceError || !advanced) return respond({ error: "Requisição repetida ou VPS revogada" }, 409);

    const jobId = typeof body.job_id === "string" && uuid.test(body.job_id) ? body.job_id : null;

    if (body.action === "poll") {
      const info = {
        agent_version: text(body.agent_version, 40), asterisk_version: text(body.asterisk_version, 80),
        metrics: cleanMetrics(body.metrics), observed: cleanObserved(body.observed), desired_hash: text(body.desired_hash, 64),
      };
      const beat = await admin.rpc("pbx_vps_heartbeat", { p_vps_id: id, p_info: info });
      if (beat.error || !isRecord(beat.data)) return respond({ error: "Falha temporária da ponte" }, 503);
      const release = cleanRelease(body.release);
      if (release) {
        const previous = await admin.from("pbx_vps_hosts").select("release").eq("id", id).maybeSingle();
        // Campo a campo: o jsonb devolve as chaves em outra ordem.
        const saved_release = previous.data?.release as { version?: string; digest?: string; drift?: string[] } | null;
        if (!previous.error && (saved_release?.version !== release.version || saved_release?.digest !== release.digest
          || String(saved_release?.drift ?? []) !== String(release.drift))) {
          const saved = await admin.from("pbx_vps_hosts").update({ release, release_at: new Date().toISOString() }).eq("id", id);
          if (!saved.error) await admin.from("pbx_release_history").insert({ vps_id: id, version: release.version, digest: release.digest, drift: release.drift.length });
        }
      }
      const reconcile = cleanReconcile(body.reconcile);
      if (reconcile) {
        const current = await admin.from("pbx_vps_hosts").select("reconcile").eq("id", id).maybeSingle();
        const saved = current.data?.reconcile as { checked_at?: number } | null | undefined;
        if (!current.error && saved?.checked_at !== reconcile.checked_at) {
          await admin.from("pbx_vps_hosts").update({ reconcile, reconcile_at: new Date().toISOString() }).eq("id", id);
        }
      }
      let job: unknown = null;
      // Só busca trabalho se o provisionador declarou que está livre (uma operação por vez).
      if (body.idle !== false) {
        const claim = await admin.rpc("pbx_vps_claim_job", { p_vps_id: id });
        if (claim.error) return respond({ error: "Falha temporária da ponte" }, 503);
        job = claim.data ?? null;
      }
      // Atualização pedida no CRM: só para quem tem atualizador. A VPS confere a assinatura por conta própria.
      let update: unknown = null;
      if (body.updater === true) {
        const next = await admin.rpc("pbx_vps_next_update", { p_vps_id: id });
        if (!next.error && isRecord(next.data)) {
          if (next.data.action === "install") {
            const signed = await admin.storage.from("pbx-releases").createSignedUrl(Number(next.data.sequence) + ".tar.gz", 900);
            if (!signed.error && signed.data?.signedUrl) update = { ...next.data, url: signed.data.signedUrl };
          } else update = next.data;
        }
      }
      // Reserva de disco para gravações, por VPS.
      const host = await admin.from("pbx_vps_hosts").select("recording_min_free_bytes").eq("id", id).maybeSingle();
      return respond({
        settings: !host.error && host.data ? { recording_min_free_bytes: Number(host.data.recording_min_free_bytes) } : null,
        update,
        next_poll_seconds: Number(beat.data.next_poll_seconds) || 30,
        desired_hash: beat.data.desired_hash ?? null,
        desired: beat.data.desired ?? null,
        job,
      });
    }

    if (body.action === "update_report") {
      const updateId = typeof body.update_id === "string" && uuid.test(body.update_id) ? body.update_id : null;
      const state = String(body.state || "");
      if (!updateId || !/^[a-z_]{4,20}$/.test(state)) return respond({ error: "Relato inválido" }, 400);
      const { data, error } = await admin.rpc("pbx_vps_report_update", { p_vps_id: id, p_update_id: updateId, p_state: state, p_detail: text(body.detail, 200) });
      if (error || !isRecord(data)) return respond({ error: "Relato recusado" }, 400);
      return respond({ cancel: data.cancel === true });
    }

    if (body.action === "step") {
      const step = String(body.step || "");
      const status = String(body.status || "");
      if (!jobId || !/^[a-z_]{3,20}$/.test(step) || !["running", "done", "failed", "skipped"].includes(status)) return respond({ error: "Etapa inválida" }, 400);
      const { data, error } = await admin.rpc("pbx_vps_report_step", { p_vps_id: id, p_job_id: jobId, p_step: step, p_status: status, p_detail: text(body.detail, 240) });
      if (error) return respond({ error: "Etapa recusada" }, 400);
      return respond({ accepted: data === true });
    }

    if (body.action === "register_agent" || body.action === "stage_agent_key") {
      const publicKey = String(body.public_key || "");
      if (!jobId || !keyShape.test(publicKey)) return respond({ error: "Chave inválida" }, 400);
      const name = body.action === "register_agent" ? "pbx_vps_register_agent" : "pbx_vps_stage_agent_key";
      const { data, error } = await admin.rpc(name, { p_vps_id: id, p_job_id: jobId, p_public_key: publicKey });
      if (error) return respond({ error: "Chave recusada" }, 409);
      return respond({ accepted: true, agent_id: data });
    }

    if (body.action === "agent_ready") {
      if (!jobId) return respond({ error: "Operação inválida" }, 400);
      const { data, error } = await admin.rpc("pbx_vps_agent_ready", { p_vps_id: id, p_job_id: jobId });
      if (error || !isRecord(data)) return respond({ error: "Consulta recusada" }, 400);
      return respond({ ready: data.ready === true });
    }

    if (body.action === "finish") {
      if (!jobId || typeof body.ok !== "boolean") return respond({ error: "Conclusão inválida" }, 400);
      const { data, error } = await admin.rpc("pbx_vps_finish_job", {
        p_vps_id: id, p_job_id: jobId, p_ok: body.ok, p_error: text(body.error, 240), p_retryable: body.retryable === true,
      });
      if (error || !isRecord(data)) return respond({ error: "Conclusão recusada" }, 400);
      return respond(data);
    }

    if (body.action === "rotate_key") {
      const publicKey = String(body.public_key || "");
      if (!keyShape.test(publicKey)) return respond({ error: "Chave inválida" }, 400);
      const { data, error } = await admin.rpc("pbx_vps_stage_key", { p_vps_id: id, p_public_key: publicKey });
      if (error) return respond({ error: "Chave recusada" }, 409);
      return respond({ accepted: data === true });
    }

    return respond({ error: "Ação desconhecida" }, 400);
  } catch (error) {
    console.error("PBX provisioner bridge error", error instanceof Error ? error.name : "unknown");
    return respond({ error: "Falha temporária da ponte" }, 503);
  }
});
