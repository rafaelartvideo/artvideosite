import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=p=>readFileSync(p,"utf8");
test("OS quote contact gate is tenant-scoped, checks the submitted version and preserves manager override",async()=>{
 const edge=read("supabase/functions/union-whatsapp-inbox/index.ts");
 assert.ok(edge.includes('permissions.has("orders.quote_contact.override")'));
 assert.ok(edge.includes('require_forwarded_quote_before_contact'));
 assert.ok(edge.includes('Number(v?.version)===quote?.version&&Boolean(v?.submitted_at)'));
 assert.ok(edge.includes('["start","prepare_media","send_media","send_text","sticker_send"].includes(action)'));
 assert.ok(edge.includes('signedOrder||explicitOrder'));
 for(const p of ["supabase/functions/union-whatsapp-inbox/index.ts","src/features/settings/infrastructure/company-settings.repository.ts","src/features/orders/presentation/OrderSettingsDialog.tsx","src/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository.ts","src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx","src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx","src/features/orders/presentation/OrderDetailsPage.tsx"])assert.ok((await transformWithEsbuild(read(p),p,{loader:p.endsWith(".tsx")?"tsx":"ts"})).code);
});
