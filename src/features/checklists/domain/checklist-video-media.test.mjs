import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8");

test("checklist pelo celular aceita vídeo MP4/MOV/WebM de até 50 MB, no máximo 3 por item, sem recompressão", () => {
  const edge = read("supabase/functions/order-mobile-checklist/index.ts");
  const gateway = read("src/features/checklists/infrastructure/order-mobile-checklist.gateway.ts");
  const page = read("src/features/checklists/presentation/MobileOrderChecklistPage.tsx");
  assert.ok(edge.includes('const ACCEPTED_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);'));
  assert.ok(edge.includes("const MAX_VIDEO_BYTES = 50 * 1024 * 1024;"));
  assert.ok(edge.includes("MAX_VIDEOS_PER_ITEM = 3"));
  // vídeos não entram na mídia da situação (galerias de imagem) e ficam presos ao item do checklist
  assert.ok(edge.includes("stage.situation_id_snapshot && !isVideo"));
  // imagens seguem com limite de 10 MB
  assert.ok(edge.includes("file.size > MAX_IMAGE_BYTES"));
  assert.ok(gateway.includes("isVideoUploadFile(file)"));
  assert.ok(gateway.includes("prepareVideoForUpload(file)"));
  assert.ok(gateway.includes('prepareImageForUpload(file, "service-photo", 10 * 1024 * 1024)'));
  assert.ok(page.includes('accept="video/mp4,video/quicktime,video/webm"'));
  assert.ok(page.includes('accept="image/*"'));
});

test("checklist no CRM aceita vídeo, limita a 3 por item e mantém vídeos fora de impressões e PDFs", () => {
  const page = read("src/features/checklists/presentation/OrderChecklistsPage.tsx");
  const entry = read("src/features/checklists/presentation/NewOrderEntryChecklist.tsx");
  const repo = read("src/features/checklists/infrastructure/checklists.repository.ts");
  const print = read("src/features/orders/application/printServiceOrderA4.ts");
  assert.ok(page.includes("ORDER_VIDEO_ACCEPT"));
  assert.ok(page.includes("MAX_VIDEO_UPLOAD_BYTES"));
  assert.ok(page.includes("MAX_ORDER_VIDEOS"));
  assert.ok(entry.includes("isVideoUploadFile(file)"));
  assert.ok(entry.includes("<video src={src}"));
  assert.ok(repo.includes("media:media(id,bucket_id,storage_path,file_name,mime_type)"));
  assert.ok(print.includes("!isOrderVideoMimeType(link.media.mime_type)"));
});
