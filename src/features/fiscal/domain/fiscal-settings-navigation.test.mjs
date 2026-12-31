import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=name=>readFileSync(new URL("../presentation/"+name,import.meta.url),"utf8");
test("new profile stays in catalog and uses fixed dialog footer",()=>{
 const settings=read("FiscalTenantSettings.tsx"), form=read("FiscalPreparationForm.tsx"), panel=read("FiscalIntegrationPanel.tsx");
 assert.ok(settings.includes("onNewProfile={model==="));
 assert.ok(!settings.includes('setNewProfileRequest(n=>n+1);setSection("preparation")'));
 assert.ok(settings.includes("profileOnly onProfileClose"));
 assert.ok(settings.includes("ref={setWizardFooter}"));
 assert.ok(form.includes("createPortal(actions,actionTarget)"));
 assert.ok(form.includes('field.name !== "origin"'));
 assert.ok(form.includes('group!==definition.steps[step]?.title'));
 assert.ok(panel.includes("Preparando novo perfil fiscal"));
 assert.ok(!settings.includes("Gerenciar perfis no Fiscontrole"));
});
test("group editor aligns input and save actions and uses primary action",()=>{
 const group=read("FiscalTaxGroupsPanel.tsx");
 assert.ok(group.includes("lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"));
 assert.ok(group.includes('variant="primary" disabled={disabled||profiles.isFetching} onClick={save}'));
});
