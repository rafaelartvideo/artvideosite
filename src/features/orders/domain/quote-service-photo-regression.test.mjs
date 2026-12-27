import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=p=>readFileSync(p,"utf8").replace(/\r\n/g,"\n");
test("quote photos are linked to commercial services, not execution tasks",async()=>{
 const workspace=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
 const editor=read("src/features/orders/presentation/OrderQuoteCommercialEditor.tsx");
 const section=read("src/features/orders/presentation/OrderQuotePhotosSection.tsx");
 const mobile=read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
 const sql=read("supabase/migrations-archive/20261214215000_quote_service_photo_targets.sql");
 const print=read("src/features/documents/domain/order-print-document.ts");
 assert.doesNotMatch(workspace,/<OrderQuotePhotosSection/);
 assert.match(editor,/actions=\{photoActions\} flush/);
 assert.match(editor,/quoteItemId=\{item.quote_item_id\}/);
 assert.match(section,/photo.quoteItemId===quoteItemId/);
 assert.match(mobile,/Selecione o serviço do orçamento/);
 assert.match(sql,/i->>'quote_item_id'=new.quote_item_id::text/);
 assert.match(print,/photo.quoteItemId===item.quote_item_id/);
 for(const [name,source] of [["workspace",workspace],["editor",editor],["section",section],["mobile",mobile],["print",print]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code,name);
});


test("quote cards keep independent height and use compact CRM image previews",()=>{
 const editor=read("src/features/orders/presentation/OrderQuoteCommercialEditor.tsx");
 const photos=read("src/features/orders/presentation/OrderQuotePhotosSection.tsx");
 assert.match(editor,/grid min-w-0 grid-cols-1 items-start/);
 assert.match(editor,/grid items-start gap-3 p-3 xl:grid-cols-2/);
 assert.doesNotMatch(editor,/flex-1 flex-col justify-center p-3\.5/);
 assert.match(photos,/h-20 w-24/);
 assert.match(photos,/flex flex-wrap items-center justify-between gap-2/);
 assert.match(photos,/variant="tertiary" size="sm"/);
 assert.match(photos,/>Selecionar<\/span>/);
});
test("mobile quote gallery waits for actual receipt and requests scoped authorized deletion",async()=>{
 const edge=read("supabase/functions/device-capture/index.ts");
 const bridge=read("src/features/orders/presentation/DeviceCaptureBridge.tsx");
 const gateway=read("src/features/orders/infrastructure/device-capture.gateway.ts");
 const mobile=read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
 const workspace=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
 const repository=read("src/features/orders/infrastructure/order-quote-photos.repository.ts");
 const sql=read("supabase/migrations-archive/20261214220000_quote_capture_photo_gallery.sql");
 assert.match(sql,/s\.created_by=auth\.uid\(\)/);
 assert.match(sql,/s\.service_order_id=new\.service_order_id/);
 assert.match(sql,/unique index service_order_quote_photos_capture_event_uidx/);
 assert.match(sql,/after insert on public\.service_order_quote_photos/);
 assert.match(edge,/sessionByToken\(admin,String\(input\.session_id/);
 assert.match(edge,/orders\.documents\.remove/);
 assert.match(edge,/\.eq\("session_id",session\.id\)\.eq\("id",eventId\)/);
 assert.match(edge,/quote_capture_link:session\.capture_context==="quote"/);
 assert.match(edge,/event\.quote_received_at\?"received":"pending"/);
 assert.match(repository,/capture_event_id:captureEventId/);
 assert.match(workspace,/if\(!editable\|\|!canRemovePhotos\)/);
 assert.match(workspace,/await removeOrderQuotePhoto\(photoId\)/);
 assert.match(bridge,/onRemoveQuotePhotoRef\.current\(removal\.photo_id,removal\.quote_item_id\)/);
 assert.match(mobile,/quotePhotos\.filter\(photo=>photo\.quote_item_id===target\.id\)/);
 assert.match(mobile,/Enviando\.\.\./);
 assert.match(mobile,/requestQuoteCapturePhotoRemoval\(pairing\.sessionId,pairing\.token,photo\.id\)/);
 for(const [name,source] of [["edge",edge],["bridge",bridge],["gateway",gateway],["mobile",mobile],["workspace",workspace],["repository",repository]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code,name);
});


test("quote removal reacts to row updates and reconciles missed notifications",()=>{
 const realtime=read("src/features/device-capture/infrastructure/mobile-session-realtime.ts");
 const bridge=read("src/features/orders/presentation/DeviceCaptureBridge.tsx");
 const edge=read("supabase/functions/device-capture/index.ts");
 const mobile=read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
 assert.ok(realtime.includes('event: "UPDATE", schema: "public", table: "device_capture_events"'));
 assert.ok(realtime.includes("payload.new?.quote_remove_requested === true"));
 assert.ok(bridge.includes("onPhotoRemovalRequested: context"));
 assert.ok(bridge.includes("window.clearInterval(removalFallback)"));
 assert.ok(edge.includes("quote_remove_requested_at"));
 assert.ok(mobile.includes("removeCapturePhoto(viewQuotePhoto)"));
 assert.ok(mobile.includes("Fotos e vídeos enviados nesta sessão"));
});


test("ordinary capture deletion waits for the authenticated receiving form and targets only its attachment",()=>{
 const edge=read("supabase/functions/device-capture/index.ts");
 const bridge=read("src/features/orders/presentation/DeviceCaptureBridge.tsx");
 const mobile=read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
 assert.ok(edge.includes('action==="ack_capture_photo"||action==="finish_capture_photo_removal"'));
 assert.ok(edge.includes('.delete().eq("session_id",session.id).eq("id",eventId).eq("event_type","photo")'));
 assert.ok(bridge.includes("await removeCapturedRef.current(photo.file,photo.kind,eventId)"));
 assert.ok(bridge.includes("await acknowledgeCapturePhoto(session.id,event.id)"));
 assert.ok(mobile.includes('aria-label="Remover foto enviada"'));
 for(const path of ["src/features/orders/presentation/OrderEquipmentSection.tsx","src/features/products/presentation/TabProducts.tsx","src/features/registrations/presentation/RegistrationPhotoField.tsx","src/features/field-tracking/presentation/VehicleWorkspace.tsx"]){assert.ok(read(path).includes("onRemoveCapturedPhoto="),path);assert.ok(read(path).includes("isCapturedPhotoPresent="),path);}
});
