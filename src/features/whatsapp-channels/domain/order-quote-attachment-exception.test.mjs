import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8");
const edge = read("supabase/functions/union-whatsapp-inbox/index.ts");
const inbox = read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
const modal = read("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx");
const repo = read("src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts");
const gallery = read("src/features/whatsapp-channels/presentation/WhatsAppOrderImages.tsx");

test("servidor: bloqueio do orçamento só aceita documento ou mídia declarados e conferidos na própria OS", () => {
  assert.ok(edge.includes("const orderAttachmentRefusal=async(orderId:string)"));
  // só start com anexo, prepare_media e send_media; texto, figurinha e áudio continuam recusados
  assert.ok(edge.includes('if(!["start","prepare_media","send_media"].includes(action))return fail;'));
  assert.ok(edge.includes('body.first_attachment===true&&!String(body.first_message||"").trim()'));
  assert.ok(edge.includes('if(String(body.text||"").trim()||String(body.first_message||"").trim()||body.reply_to_message_id!==undefined)'));
  assert.ok(edge.includes('["file","image","video"].includes(mediaType)'));
  assert.ok(edge.includes('mediaMime!=="application/pdf"'));
  // vínculo com a OS e com a empresa
  assert.ok(edge.includes('.eq("organization_id",org).eq("id",mediaId)'));
  assert.ok(edge.includes('path.startsWith("orders/"+orderId+"/")'));
  for (const table of ["service_order_media", "service_order_situation_media", "service_order_quote_photos", "service_order_checklist_item_media"]) assert.ok(edge.includes(table), table);
  assert.ok(edge.includes('.eq("source_order_id",orderId)'));
  assert.ok(edge.includes('template.document_type==="ORCAMENTO"'));
  // o gate continua sendo consultado em todo envio contextual; a exceção só entra quando não está liberado
  assert.ok(edge.includes('const refusal=result.state==="unavailable"'));
  assert.ok(edge.includes("await orderAttachmentRefusal(orderId)"));
});

test("compositor: conversa continua visível, texto livre e mídias avulsas ficam bloqueados", () => {
  assert.ok(!inbox.includes("if(orderContactBlocked)return orderContactFeedback;"));
  assert.ok(!inbox.includes("orderContactBlocked ? orderContactFeedback :"));
  assert.ok(inbox.includes("const restricted=Boolean(orderContactBlocked);"));
  assert.ok(inbox.includes("Envio de mensagens bloqueado até o orçamento. Você pode enviar documentos e mídias desta OS."));
  for (const guard of ["disabled={!mediaEnabled || busy || restricted ||", "disabled={first || restricted ||", "disabled={busy || restricted} onClick={() => setEmojiOpen", "disabled={busy || restricted}", "{!restricted && !value.trim()", "{!restricted && <button type=\"button\" role=\"menuitem\" onClick={()=>void openQuickReplies()}"]) {
    assert.ok(inbox.includes(guard), guard);
  }
  // anexos de documentos e imagens da OS continuam disponíveis
  assert.ok(inbox.includes("Enviar documento da OS"));
  assert.ok(inbox.includes("Enviar imagem da OS"));
  assert.ok(inbox.includes('onChooseMedia(file,{kind:"document",template_id:templateId})'));
  assert.ok(inbox.includes('onChooseMedia(file,{kind:"media",media_id:image.id})'));
  assert.ok(inbox.includes("if(orderContactBlocked && !orderAttachment)"));
  // texto e legenda nunca saem durante o bloqueio
  assert.ok(inbox.includes('const text = orderContactBlocked ? "" :'));
  assert.ok(inbox.includes('const message=orderContactBlocked ? "" : finishedFirstMessage.trim();'));
  assert.equal((inbox.match(/order_attachment:orderAttachment/g) || []).length, 2);
  assert.ok(repo.includes("order_attachment:orderAttachment"));
  assert.ok(modal.includes("quoteContactBlocked && (!attachment || !orderAttachment || message.trim())"));
});

test("seletor da OS lista vídeos MP4 da própria OS com limite de 25 MB", () => {
  assert.ok(gallery.includes("MAX_WHATSAPP_VIDEO_BYTES=25*1024*1024"));
  assert.ok(gallery.includes('type:"video/mp4"'));
  assert.ok(gallery.includes('type={image.kind==="video"?"video":"image"}'));
});

test("compositor compartilhado exibe ação do orçamento no lugar de enviar, sem esconder os anexos permitidos",()=>{
  assert.ok(inbox.includes('restricted && !authorizedAttachment ?'));
  assert.ok(inbox.includes('placeholder={restricted ? "Orçamento pendente"'));
  assert.ok(inbox.includes('!embedded && finalizedBadge(selected)'));
  assert.ok(!inbox.includes('Sem protocolo ativo'));
  assert.ok(modal.includes('orderContactFeedback={quoteContactAction}'));
  assert.ok(inbox.includes('osDraft.onSend(restricted?"":value.trim()'));
});
