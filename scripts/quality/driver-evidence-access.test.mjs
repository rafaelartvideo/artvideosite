import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const functionBody = sql => {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION private.logistics_evidence_access");
  return sql.slice(start, sql.indexOf("$function$;", start) + "$function$;".length);
};

const audit = read("supabase/migrations/20261223140000_logistics_direct_confirmation.sql");
const video = read("supabase/migrations/20261223150906_driver_evidence_video.sql");
const REGEX_OLD = "((photo|label)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)";
const REGEX_NEW = "(photo-[0-9a-f-]{36}[.](jpg|png|webp|mp4|mov|webm)|label-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)";

test("a migration de vídeo muda somente a regex do nome: toda a trava de autorização vigente é preservada", () => {
  const current = functionBody(audit);
  const next = functionBody(video);
  assert.ok(current.includes(REGEX_OLD));
  assert.equal(next, current.replace(REGEX_OLD, REGEX_NEW));
});

test("escrita: só o motorista dono da jornada, na etapa arrived, dentro da própria empresa e operação", () => {
  const sql = functionBody(video);
  // dono do caminho = usuário autenticado
  assert.match(sql, /split_part\(p_name,'\/',3\)=\(select auth\.uid\(\)\)::text/);
  // a etapa de operação exige ser o motorista da jornada (gerente sem a jornada não escreve foto, vídeo ou assinatura)
  assert.match(sql, /\)\) and private\.owns_logistics_shift\(j\.organization_id,j\.shift_id\)\) or \(split_part\(p_name,'\/',4\) like 'label-%'/);
  assert.match(sql, /j\.status='arrived' or \(\(j\.kind='pickup' and j\.status='assigned'\) or \(j\.kind='delivery' and j\.status='loaded'\)\) and exists\(select 1 from public\.logistics_displacements/);
  // exceção da etiqueta continua restrita a gestores e a etiquetas
  assert.match(sql, /split_part\(p_name,'\/',4\) like 'label-%' and j\.status in \('requested','assigned','loaded'\)/);
  // vídeo nunca entra nos ramos de etiqueta nem de assinatura
  assert.doesNotMatch(sql, /label-[^|)]*mp4|signature-[^|)]*mp4/);
});

test("isolamento entre empresas: empresa e operação vêm do caminho e precisam existir em logistics_jobs", () => {
  const sql = functionBody(video);
  assert.match(sql, /j\.organization_id::text=split_part\(p_name,'\/',1\) and j\.id::text=split_part\(p_name,'\/',2\)/);
  assert.match(sql, /select \(select auth\.uid\(\)\) is not null/);
});

test("leitura continua respeitando can_read_linked_logistics_evidence", () => {
  const sql = functionBody(video);
  assert.match(sql, /\(not p_write and private\.can_read_linked_logistics_evidence\(p_name\)\) or exists/);
});

test("regex do nome: aceita evidências antigas e vídeos; recusa o resto", () => {
  const regex = new RegExp(video.match(/p_name ~ '([^']+)'/)[1]);
  const uuid = () => crypto.randomUUID();
  const folder = `${uuid()}/${uuid()}/${uuid()}`;
  // compatibilidade com evidências antigas
  for (const name of [`photo-${uuid()}.jpg`, `photo-${uuid()}.png`, `photo-${uuid()}.webp`, `label-${uuid()}.jpg`, `label-${uuid()}.webp`, `signature-${uuid()}.png`])
    assert.ok(regex.test(`${folder}/${name}`), name);
  // vídeo só como foto de evidência
  for (const ext of ["mp4", "mov", "webm"]) assert.ok(regex.test(`${folder}/photo-${uuid()}.${ext}`), ext);
  for (const name of [`label-${uuid()}.mp4`, `signature-${uuid()}.mp4`, `signature-${uuid()}.jpg`, `photo-${uuid()}.exe`, `photo-${uuid()}.html`, `photo-${uuid()}.svg`, `photo-${uuid()}.MP4`, `video-${uuid()}.mp4`, `photo-${uuid()}.mp4.exe`])
    assert.ok(!regex.test(`${folder}/${name}`), name);
  assert.ok(!regex.test(`${uuid()}/${uuid()}/photo-${uuid()}.mp4`), "falta a pasta do motorista");
  assert.ok(!regex.test(`../${folder}/photo-${uuid()}.mp4`));
  assert.ok(!regex.test(`${folder}/x/photo-${uuid()}.mp4`));
});

test("bucket de evidências do motorista: vídeo liberado até 50 MB, sem tornar o bucket público", () => {
  assert.match(video, /file_size_limit = 52428800/);
  assert.match(video, /allowed_mime_types = '\{image\/jpeg,image\/png,image\/webp,video\/mp4,video\/quicktime,video\/webm\}'/);
  assert.doesNotMatch(video, /public\s*=\s*true/i);
  assert.doesNotMatch(video, /create policy|drop policy|alter policy/i);
});

test("evidência manual da conclusão da OS não passa pelo bucket do motorista e segue autorizada pelo CRM", () => {
  const repository = read("src/features/orders/infrastructure/order-documents.repository.ts");
  const attach = repository.slice(repository.indexOf("export async function attachOrderSituationDocument"), repository.indexOf("export async function removeOrderSituationDocument"));
  assert.match(attach, /from\("service-images"\)/);
  assert.match(attach, /attach_service_order_attachment/);
  assert.doesNotMatch(attach, /logistics-evidence/);
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  assert.match(hook, /hasPermission\("orders\.section\.images"\)/);
});

test("sincronização do motorista só acrescenta anexos na OS e preserva os manuais", () => {
  const sync = read("supabase/functions/driver-evidence-sync/index.ts");
  assert.doesNotMatch(sync, /\.delete\(\)\s*\.eq\("organization_id", org\)\s*\.eq\("service_order_id"/);
  assert.doesNotMatch(sync, /from\("service_order_situation_media"\)\.delete/);
  assert.match(sync, /from\("service_order_situation_media"\)\.insert/);
  assert.match(sync, /driver_evidence_sources_v1/);
  assert.match(sync, new RegExp(String.raw`source\.startsWith\(\`\$\{org\}/\$\{job\}/\$\{driverId\}/photo-\`\)`));
  // evidência manual e a do motorista usam o mesmo tipo "Evidência de entrega" e aparecem juntas
  assert.match(sync, /evidência de entrega/);
  const mobile = read("supabase/functions/order-mobile-checklist/index.ts");
  assert.match(mobile, /deliveryTypeIds\.has\(typeId\)/);
});

test("obrigatoriedade de evidência de entrega e de comprovante segue as regras existentes", () => {
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  assert.match(hook, /deliveryEvidenceRequired/);
  assert.match(hook, /paymentProofRequired/);
  const payment = read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  assert.match(payment, /completion\.deliveryEvidenceRequired\?"\(obrigatório\)":completion\.deliveryFromLogistics\?"\(dispensado nesta OS\)":"\(opcional\)"/);
  assert.match(payment, /completion\.deliveryFromLogistics/);
});
