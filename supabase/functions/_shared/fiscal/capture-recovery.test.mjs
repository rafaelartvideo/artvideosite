import test from "node:test";import assert from "node:assert/strict";import {nfseRecoveryFilters,captureErrorCode} from "./capture-recovery.mjs";import {fiscalFilterKey} from "./sync-worker.mjs";import {fiscalDocumentFilters} from "./fiscal-document-filters.mjs";
test("recent service invoice recovery uses a separate valid date cursor in Brazil",()=>{
 const filters=nfseRecoveryFilters(Date.parse("2026-12-05T01:00:00Z"));
 assert.deepEqual(filters,{ator:"PREST",data_ini:"2026-11-28",data_fim:"2026-12-04"});
 assert.deepEqual(fiscalDocumentFilters("nfse",filters),{data_ini:"2026-11-28",data_fim:"2026-12-04",ator:"PREST"});
 assert.notEqual(fiscalFilterKey(filters),fiscalFilterKey({}));
 assert.notEqual(fiscalFilterKey(filters),fiscalFilterKey(nfseRecoveryFilters(Date.parse("2026-12-05T04:00:00Z"))));
});
test("capture diagnostics never return raw provider errors or credentials",()=>{
 assert.equal(captureErrorCode(Error("token secret")),"FISCAL_PROVIDER_UNAVAILABLE");
 assert.equal(captureErrorCode(Error("FISCAL_CURSOR_CONFLICT")),"FISCAL_CURSOR_CONFLICT");
});
