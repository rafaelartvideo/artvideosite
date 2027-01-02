import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL("../../../../"+path, import.meta.url),"utf8");
test("visor compartilhado mostra autoria persistida também para vídeos e diferencia rascunhos",()=>{
  const viewer=read("src/features/orders/presentation/OrderImages.tsx");
  assert.equal((viewer.match(/attribution=\{attribution\}/g)||[]).length,2);
  assert.match(viewer,/getMediaUploadAttribution\(image.mediaId!\)/);
  assert.match(viewer,/image.file && !image.mediaId && !image.attribution/);
  assert.match(viewer,/Usuário não identificado/);
  assert.match(read("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx"),/Anexado por: <strong>\{attribution.name\}/);
  const repository=read("src/shared/infrastructure/media.repository.ts");
  assert.match(repository,/uploaded_by: session.user.id/);
  assert.match(repository,/profiles!media_uploaded_by_fkey\(full_name\)/);
});
test("documentos, evidências e fotos técnicas preservam o responsável original",()=>{
  assert.match(read("src/features/orders/presentation/OrderDocumentsPage.tsx"),/attribution: situationDocumentAttribution\(document\)/);
  assert.match(read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx"),/situationDocumentAttribution\(saved\)/);
  assert.match(read("src/features/field-tracking/presentation/LogisticsEvidence.tsx"),/actorId:row.actor_id/);
  const sql=read("supabase/migrations/20270101223000_order_task_photo_attribution.sql");
  assert.match(sql,/private.can_view_service_order\(p_service_order_id\)/);
  assert.match(sql,/private.is_my_technician_task\(p_item_id,'technician_panel.data.photos'\)/);
  assert.match(sql,/'uploaded_by',photo.uploaded_by/);
  assert.match(sql,/'uploaded_by',media.uploaded_by/);
});
