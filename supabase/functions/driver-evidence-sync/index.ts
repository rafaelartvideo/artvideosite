import { createClient } from "npm:@supabase/supabase-js@2.112.3";

// Copia as fotos de evidência registradas pelo motorista (bucket logistics-evidence)
// para os anexos da OS (bucket service-images), uma única vez por arquivo.
// A autorização vem do banco: driver_evidence_sources_v1 só responde ao motorista
// dono da jornada, com a operação já confirmada.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILES = 10;
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };

const TYPE_NAMES: Record<string, { label: string; aliases: string[] }> = {
  delivery: { label: "Evidência de entrega", aliases: ["evidência de entrega", "evidencia de entrega"] },
  pickup: { label: "Evidência de coleta", aliases: ["evidência de coleta", "evidencia de coleta"] },
};

function videoTypeFor(path: string) {
  return VIDEO_TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

function extensionFor(path: string, contentType: string) {
  if (contentType === "video/mp4" || path.endsWith(".mp4")) return "mp4";
  if (contentType === "video/quicktime" || path.endsWith(".mov")) return "mov";
  if (contentType === "video/webm" || path.endsWith(".webm")) return "webm";
  if (contentType === "image/png" || path.endsWith(".png")) return "png";
  if (contentType === "image/webp" || path.endsWith(".webp")) return "webp";
  return "jpg";
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ success: false, error: "Método não permitido." }, 405);

  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.toLowerCase().startsWith("bearer ")) {
    return json({ success: false, error: "Sessão indisponível." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ success: false, error: "Integração não configurada." }, 500);
  }

  const body = await request.json().catch(() => null) as { organization_id?: string; job_id?: string } | null;
  const org = String(body?.organization_id ?? "");
  const job = String(body?.job_id ?? "");
  if (!UUID.test(org) || !UUID.test(job)) return json({ success: false, error: "Operação inválida." }, 400);

  // Cliente com a identidade do motorista: o banco decide se a operação é dele.
  const user = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const { data: userData, error: userError } = await user.auth.getUser();
    if (userError || !userData.user) return json({ success: false, error: "Sessão inválida." }, 401);
    const driverId = userData.user.id;

    const { data: sources, error: sourceError } = await user.rpc("driver_evidence_sources_v1", { p_org: org, p_job: job });
    if (sourceError) return json({ success: false, error: "Evidências indisponíveis para esta operação." }, 403);

    const orderId = String(sources?.order_id ?? "");
    const kind = sources?.kind === "pickup" ? "pickup" : "delivery";
    const files = (Array.isArray(sources?.files) ? sources.files : []).slice(0, MAX_FILES) as { path: string }[];
    if (!UUID.test(orderId)) return json({ success: false, error: "OS indisponível." }, 409);
    if (files.length === 0) return json({ success: true, copied: 0 });

    // Tipo de anexo da OS (cria apenas se a empresa ainda não tiver).
    const names = TYPE_NAMES[kind];
    const { data: types, error: typesError } = await admin
      .from("attachment_types").select("id,name,is_active").eq("organization_id", org);
    if (typesError) throw typesError;
    let type = (types ?? []).find(item => names.aliases.includes(String(item.name).trim().toLowerCase()));
    if (!type) {
      const { data: created, error: createError } = await admin
        .from("attachment_types").insert({ organization_id: org, name: names.label, is_active: true })
        .select("id,name,is_active").single();
      if (createError) throw createError;
      type = created;
    } else if (type.is_active !== true) {
      await admin.from("attachment_types").update({ is_active: true }).eq("id", type.id).eq("organization_id", org);
    }

    let copied = 0;
    for (const file of files) {
      const source = String(file.path ?? "");
      // O caminho precisa pertencer a esta empresa, operação e motorista.
      if (!source.startsWith(`${org}/${job}/${driverId}/photo-`)) continue;

      const { data: reserved } = await admin.from("logistics_evidence_order_links")
        .select("source_path").eq("organization_id", org).eq("source_path", source).maybeSingle();
      if (reserved) continue;

      const download = await admin.storage.from("logistics-evidence").download(source);
      if (download.error || !download.data) continue;
      const videoType = videoTypeFor(source);
      if (download.data.size <= 0 || download.data.size > (videoType ? MAX_VIDEO_BYTES : MAX_BYTES)) continue;
      const contentType = videoType ?? (download.data.type || "image/jpeg");
      const target = `orders/${orderId}/attachments/${Date.now()}-${crypto.randomUUID()}.${extensionFor(source, contentType)}`;

      const upload = await admin.storage.from("service-images")
        .upload(target, download.data, { contentType, upsert: false });
      if (upload.error) continue;

      // Reserva a origem primeiro: se outra chamada concorrente já copiou, descarta a cópia.
      const { error: reserveError } = await admin.from("logistics_evidence_order_links")
        .insert({ organization_id: org, source_path: source, job_id: job, order_id: orderId });
      if (reserveError) {
        await admin.storage.from("service-images").remove([target]);
        continue;
      }

      try {
        const label = kind === "pickup" ? "coleta" : "entrega";
        const { data: media, error: mediaError } = await admin.from("media").insert({
          organization_id: org,
          bucket_id: "service-images",
          storage_path: target,
          file_name: `evidencia-${label}-${source.split("/").pop()}`,
          file_size: download.data.size,
          mime_type: contentType,
          alt_text: `Evidência de ${label} registrada pelo motorista`,
          uploaded_by: driverId,
        }).select("id").single();
        if (mediaError || !media) throw mediaError ?? new Error("media");

        const { error: linkError } = await admin.from("service_order_situation_media").insert({
          organization_id: org,
          service_order_id: orderId,
          situation_id: null,
          media_id: media.id,
          uploaded_by: driverId,
          attachment_type_id: type!.id,
        });
        if (linkError) throw linkError;

        await admin.from("logistics_evidence_order_links").update({ media_id: media.id })
          .eq("organization_id", org).eq("source_path", source);
        copied += 1;
      } catch (_error) {
        // Desfaz a reserva para a próxima tentativa recomeçar do zero.
        await admin.from("logistics_evidence_order_links").delete().eq("organization_id", org).eq("source_path", source);
        await admin.storage.from("service-images").remove([target]);
      }
    }
    return json({ success: true, copied });
  } catch (error) {
    console.error("driver-evidence-sync failed", (error as { code?: string })?.code ?? "unknown");
    return json({ success: false, error: "Falha ao aproveitar as evidências na OS." }, 500);
  }
});
