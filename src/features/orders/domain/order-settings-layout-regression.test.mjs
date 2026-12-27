import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("Documentos abre Anexos por padrão, sem descrições em Anexos e Impressão", async () => {
  const documents = read("src/features/documents/presentation/TabDocuments.tsx");
  assert.ok((await transformWithEsbuild(documents, "TabDocuments.tsx", { loader: "tsx" })).code);
  assert.match(documents, /: "attachments"\);/);
  assert.match(documents, /setSection\(routeResourceId \? "printing" : "attachments"\)/);
  assert.match(documents, /\["printing", "attachments", "labels", "printers"\]/);
  assert.doesNotMatch(documents, /Cadastre os tipos exibidos ao adicionar arquivos aos documentos de uma OS/);
  assert.doesNotMatch(documents, /Crie e configure os modelos disponíveis no menu Imprimir dos detalhes da OS/);
  assert.doesNotMatch(documents, /<DocumentsAreaHeader\s+title="Anexos"/);
  assert.doesNotMatch(documents, /<DocumentsAreaHeader\s+title="Impressão"/);
});

test("engrenagem das OS aparece junto do título, não no grupo de ações", async () => {
  const header = read("src/features/orders/presentation/OrdersHeader.tsx");
  assert.ok((await transformWithEsbuild(header, "OrdersHeader.tsx", { loader: "tsx" })).code);
  assert.match(header, /title=\{<span className="inline-flex flex-wrap items-center gap-2"/);
  assert.match(header, /Ordens de Serviço\s*\{canConfigure && onConfigure/);
  assert.match(header, /<Settings size=\{20\} strokeWidth=\{2\}/);
  const inbox = read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  const trigger = inbox.slice(inbox.indexOf("data-whatsapp-attendance-settings-trigger"), inbox.indexOf("data-whatsapp-attendance-settings-trigger")+800);
  const sharedClass = "flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border admin-action-neutral-outline bg-card text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
  assert.ok(header.includes(sharedClass));
  assert.ok(trigger.includes(sharedClass));
  assert.equal((header.match(/<Settings size=\{20\} strokeWidth=\{2\}/g) || []).length, 1);
});

test("campos da OS são apresentados em duas colunas com ajuda contextual e selects padrão", async () => {
  const rules = read("src/features/orders/presentation/OrderRulesSettings.tsx");
  assert.ok((await transformWithEsbuild(rules, "OrderRulesSettings.tsx", { loader: "tsx" })).code);
  assert.match(rules, /sm:grid-cols-2/);
  assert.match(rules, /fieldDescriptions\[key\]/);
  assert.match(rules, /<AdminSelect ariaLabel=\{"Exigência: " \+ title\}/);
  assert.match(rules, /<AdminSelect ariaLabel=\{"Etapa: " \+ title\}/);
  assert.match(rules, /<AdminSelect ariaLabel="Aplicar a"/);
  assert.doesNotMatch(rules, /<RuleSelect/);
  assert.doesNotMatch(rules, /Salvar regras/);
});

test("salvamento único grava somente os escopos alterados, incluindo as colunas", async () => {
  const dialog = read("src/features/orders/presentation/OrderSettingsDialog.tsx");
  const rules = read("src/features/orders/presentation/OrderRulesSettings.tsx");
  assert.ok((await transformWithEsbuild(dialog, "OrderSettingsDialog.tsx", { loader: "tsx" })).code);
  assert.match(dialog, /const settingsDirty = rulesDirty \|\| proofDirty \|\| deliveryDirty \|\| flowDirty \|\| contactDirty \|\| invoiceDirty \|\| whatsappValidationDirty;/);
  assert.match(dialog, /const anyChanges = settingsDirty \|\| columnsDirty;/);
  assert.match(dialog, /if \(columnsDirty\) await onSaveColumns\(columnDraft\)/);
  assert.match(dialog, /if \(rulesDirty\) await rulesRef\.current\?\.saveChanges\(\)/);
  assert.match(dialog, /if \(proofDirty \|\| deliveryDirty \|\| flowDirty \|\| contactDirty \|\| invoiceDirty \|\| whatsappValidationDirty\)/);
  assert.match(dialog, /require_forwarded_quote_before_contact:\s*requireQuoteContact/);
  assert.match(dialog, /require_delivery_evidence_on_completion: requireDeliveryEvidence/);
  assert.match(dialog, /scope: "orders"/);
  assert.match(dialog, /disabled=\{!anyChanges/);
  assert.equal((dialog.match(/>Salvar<\/BtnPrimary>/g) || []).length, 1);
  assert.match(rules, /changedEntries/);
  assert.match(rules, /Object\.entries\(drafts\)/);
  assert.match(rules, /setDrafts\(previous/);
  assert.match(rules, /saveChanges: async \(\) =>/);
});


test("modal de configuração usa seções, controles segmentados e restauração do escopo no rodapé",async()=>{
 const dialog=read("src/features/orders/presentation/OrderSettingsDialog.tsx");
 const rules=read("src/features/orders/presentation/OrderRulesSettings.tsx");
 const custom=read("src/features/orders/presentation/OrderCustomFieldsEditor.tsx");
 for(const [name,source] of [["dialog",dialog],["rules",rules],["custom",custom]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
 assert.match(dialog,/<Section title="Conclusão da OS">/);
 assert.match(dialog,/md:grid-cols-2/);
 assert.match(dialog,/notifyAdmin\("Alterações das Ordens de Serviço salvas com sucesso\."/);
 assert.match(dialog,/className="space-y-5"/);
 assert.equal((dialog.match(/<Checkbox/g)||[]).length,2);
 assert.match(dialog,/checked=\{requireDeliveryEvidence\}/);
 assert.doesNotMatch(dialog,/type="checkbox"/);
 assert.match(dialog,/footer=\{[\s\S]*?rulesRef\.current\?\.restoreDefaults\(\)[\s\S]*?Restaurar padrão/);
 assert.match(rules,/restoreDefaults: \(\) => \{ if \(canRestore\) editCurrent\(\{\}\); \}/);
 assert.match(rules,/\[selectedKey\]: \{ scope, serviceId: serviceKey, equipmentId: equipmentKey, rules: next \}/);
 assert.doesNotMatch(rules,/>Restaurar padrão</);
 assert.match(rules,/<CrmHelp label=\{title\}>\{fieldDescriptions\[key\]\}/);
 assert.match(rules,/<CrmHelp label=\{title\}>\{photoDescriptions\[key\]\}/);
 assert.match(rules,/label:scope==="company"\?"Padrão":"Herdar"/);
 assert.match(rules,/delete next\.parts_request_required/);
 assert.match(custom,/<Section title=/);
 assert.match(custom,/<CrmHelp label="Campos extras"/);
 assert.doesNotMatch(custom,/<select\b/);
});
