import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {classificationStatusLabel,draftErrorLabel,fiscalStateLabel} from "./fiscal-labels.mjs";

test("a situação da classificação nunca mostra código interno",()=>{
 assert.equal(classificationStatusLabel("reference_requires_validity_review"),"Confirme a vigência antes de usar");
 assert.equal(classificationStatusLabel("some_new_internal_code"),"Confirme a vigência antes de usar");
 assert.equal(classificationStatusLabel("Vigente até 31/12"),"Vigente até 31/12");
 assert.equal(classificationStatusLabel(null),"");
});
test("erros de rascunho e situações viram frases",()=>{
 assert.match(draftErrorLabel("FISCAL_RESULT_UNCERTAIN"),/não foi confirmado/);
 assert.match(draftErrorLabel("FISCAL_UNKNOWN_CODE"),/não foi concluída/);
 assert.equal(draftErrorLabel(""),"");
 assert.equal(fiscalStateLabel("issue_uncertain"),"Emissão inconclusiva");
 assert.equal(fiscalStateLabel("brand_new_state"),"Situação a confirmar");
});
test("as telas usam as traduções",()=>{
 const read=file=>readFileSync("src/features/fiscal/presentation/"+file,"utf8");
 for(const file of ["FiscalPartnerPanel.tsx","FiscalClassificationField.tsx"])assert.ok(read(file).includes("classificationStatusLabel("),file);
 assert.ok(read("FiscalTenantWorkspace.tsx").includes("draftErrorLabel(op.error_code)"));
 assert.ok(read("NfeHomologationPanel.tsx").includes("fiscalStateLabel(d.state)"));
});
