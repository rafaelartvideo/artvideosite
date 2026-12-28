import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");
const compile = async path => {
  const { code } = await transformWithEsbuild(read(path), path, { loader: "ts" });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
};

test("reconhece vídeos de OS por MIME ou, sem MIME, pela extensão", async () => {
  const m = await compile("src/features/orders/domain/order-image.ts");
  assert.equal(m.isOrderVideoFile({ type: "video/mp4", name: "a.mp4" }), true);
  assert.equal(m.isOrderVideoFile({ type: "video/quicktime", name: "a.mov" }), true);
  assert.equal(m.isOrderVideoFile({ type: "", name: "IMG_01.MOV" }), true);
  assert.equal(m.isOrderVideoFile({ type: "image/png", name: "foto.mp4" }), false);
  assert.equal(m.isOrderVideoFile({ type: "image/jpeg", name: "foto.jpg" }), false);
  assert.equal(m.isOrderVideoFile({ type: "application/pdf", name: "doc.pdf" }), false);
  assert.equal(m.videoMimeTypeForFile({ type: "", name: "a.mov" }), "video/quicktime");
  assert.equal(m.videoMimeTypeForFile({ type: "", name: "a.webm" }), "video/webm");
  assert.equal(m.MAX_ORDER_VIDEO_BYTES, 50 * 1024 * 1024);
});

test("imagem salva é vídeo pelo MIME gravado em media", async () => {
  const m = await compile("src/features/orders/domain/order-image.ts");
  assert.equal(m.isOrderVideoImage({ name: "x", media: { mime_type: "video/mp4" } }), true);
  assert.equal(m.isOrderVideoImage({ name: "x", media: { mime_type: "image/jpeg", file_name: "a.jpg" } }), false);
  assert.equal(m.isOrderVideoImage({ name: "clip.webm" }), true);
});

test("fluxo de anexos reutiliza os mesmos componentes e o mesmo bucket para vídeo", () => {
  const images = read("src/features/orders/presentation/OrderImages.tsx");
  const repo = read("src/features/orders/infrastructure/order-images.repository.ts");
  const hook = read("src/features/orders/application/useOrderImages.ts");
  assert.ok(images.includes('type="video"'));
  assert.ok(images.includes("ORDER_VIDEO_ACCEPT"));
  assert.ok(images.includes("useMediaUrl(image.url || isVideo ? null : image.mediaId"));
  assert.ok(repo.includes("MAX_ORDER_VIDEO_BYTES"));
  assert.ok(repo.includes('"service-images"'));
  assert.ok(hook.includes("selectOrderMediaFiles"));
});

test("limites de imagens e vídeos são independentes", async () => {
  const { code } = await transformWithEsbuild(read("src/features/orders/application/useOrderImages.ts"), "h.ts", { loader: "ts" });
  assert.ok(code.includes("MAX_ORDER_VIDEOS"));
});

test("Usar celular envia e reproduz vídeo pelo mesmo canal das fotos, sem novo fluxo", () => {
  const edge = read("supabase/functions/device-capture/index.ts");
  const gateway = read("src/features/orders/infrastructure/device-capture.gateway.ts");
  const mobile = read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
  assert.ok(edge.includes('ACCEPTED_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"])'));
  assert.ok(edge.includes("MAX_VIDEO_BYTES = 50 * 1024 * 1024"));
  // vídeo só na captura da OS: orçamento, cadastro e produto continuam só com imagem
  assert.ok(edge.includes('session.capture_context === "quote" || session.capture_context === "registration" || session.capture_context === "product"'));
  assert.ok(edge.includes("Vídeos só podem ser enviados na captura da OS."));
  assert.ok(edge.includes('countQuery.like("mime_type", "video/%")'));
  assert.ok(gateway.includes("isOrderVideoFile(file)"));
  assert.ok(gateway.includes("const preparedFile = isVideo ? await prepareVideoForUpload(file) : await prepareImageForUpload"));
  assert.ok(mobile.includes('accept="video/*"'));
  assert.ok(mobile.includes("sendOrderVideo"));
  assert.ok(mobile.includes('ref={videoCameraInputRef} type="file" accept="video/*" capture="environment"'));
  assert.ok(mobile.includes('ref={videoInputRef} type="file" accept="video/*" className="hidden"'));
  assert.ok(mobile.includes("Gravar vídeo") && mobile.includes("Selecionar vídeo"));
  assert.ok(mobile.includes("Registros do sintoma"));
  assert.ok(mobile.includes("<video src={viewQuotePhoto.url} controls"));
});

test("recebimento físico não cria registro automático no histórico e o Salvar não fica travado", async () => {
  const m = await compile("src/features/orders/domain/order-provisional-equipment.ts");
  assert.equal(m.receiptHistoryNote(["receipt"]), "Recebimento físico confirmado.");
  assert.equal(
    m.receiptHistoryNote(["receipt", "serial_number", "photo_label", "technical:123e4567-e89b-12d3-a456-426614174000", "serial_number"]),
    "Recebimento físico confirmado. Equipamento preenchido: número de série, foto da etiqueta, dados técnicos.",
  );
  assert.ok(!read("src/features/orders/application/useOrderEditorWorkflow.ts").includes("createServiceOrderHistoryNote"));
  assert.ok(!read("src/features/orders/presentation/OrderEditorPage.tsx").includes("disabled={!form.confirm_equipment_receipt"));
});

test("eventos reais exibem data e hora completas pelo formatador compartilhado", () => {
  for (const [file, text] of [
    ["src/features/nfse/presentation/NfsePage.tsx", "formatDateTime(draft.created_at)"],
    ["src/features/inventory/presentation/InventorySaleWindowStatus.tsx", "formatDateTime(batch.received_at)"],
    ["src/features/platform-billing/presentation/UnionPlatformFinance.tsx", "formatDateTime(charge.paid_at)"],
    ["src/features/marketplace/presentation/MarketplaceRequestsPanel.tsx", "formatDateTime(item.created_at)"],
    ["src/features/telephony/presentation/PbxCrmContactPanel.tsx", "formatDateTime(parsed)"],
  ]) assert.ok(read(file).includes(text), file);
});

test("vídeos nas fotos da solução e do orçamento: limites próprios, sem otimizador de imagem e fora do documento impresso", () => {
  const media = readFileSync("src/shared/infrastructure/media.repository.ts", "utf8");
  assert.ok(media.includes("isVideoUploadFile(file) ? await prepareVideoForUpload(file)"));
  const optimizer = readFileSync("src/shared/application/upload-file-optimizer.ts", "utf8");
  assert.ok(optimizer.includes("MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024"));
  const hook = readFileSync("src/features/orders/application/useOrderImages.ts", "utf8");
  assert.ok(hook.includes("const selected = selectOrderMediaFiles(current, files);"));
  const resolution = readFileSync("src/features/orders/presentation/OrderResolutionPage.tsx", "utf8");
  assert.ok(resolution.includes("ORDER_VIDEO_ACCEPT") && resolution.includes("{solutionVideoCount}/{MAX_ORDER_VIDEOS} vídeos"));
  const quote = readFileSync("src/features/orders/infrastructure/order-quote-photos.repository.ts", "utf8");
  assert.ok(quote.includes("isOrderVideoFile(file)") && quote.includes("excede 50 MB"));
  const details = readFileSync("src/features/orders/presentation/OrderDetailsPage.tsx", "utf8");
  assert.ok(details.includes("photos.filter(photo => !photo.isVideo)"), "o orçamento impresso não recebe vídeo");
});

test("new video uploads share the same optimizer and native outbox stages final bytes only once", () => {
  for (const file of [
    "src/features/orders/infrastructure/order-images.repository.ts",
    "src/features/orders/infrastructure/order-documents.repository.ts",
    "src/features/orders/infrastructure/device-capture.gateway.ts",
    "src/features/checklists/infrastructure/order-mobile-checklist.gateway.ts",
    "src/features/field-tracking/infrastructure/logistics-evidence.repository.ts",
    "src/features/customers/presentation/CrmCreativeLibrary.tsx",
    "src/features/management/infrastructure/management.repository.ts",
    "src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx",
  ]) assert.ok(read(file).includes("prepareVideoForUpload("), file);
  const native = read("apps/motorista/lib/modules/motorista/application/motorista_controller.dart");
  assert.ok(native.includes("await optimizeVideoForUpload(path)"));
  assert.ok(native.includes("final source = optimized ?? path;"));
  assert.ok(native.includes("videoExtension(source) ?? photoExtension(source)"));
  assert.ok(!read("apps/motorista/lib/modules/motorista/infrastructure/driver_api.dart").includes("optimizeVideoForUpload"), "do not recompress on retries");
});
