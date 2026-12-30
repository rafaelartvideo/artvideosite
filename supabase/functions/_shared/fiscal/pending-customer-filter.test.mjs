import test from "node:test";
import assert from "node:assert/strict";
import {pendingCustomerFilter} from "./tenant-workspace.mjs";

test("pending fiscal search distinguishes customer names and CPF/CNPJ",()=>{
 assert.equal(pendingCustomerFilter(undefined,["name"],["document"]),null);
 assert.equal(pendingCustomerFilter("Maria",["name"],["document"]),'name.ilike."%Maria%"');
 assert.equal(pendingCustomerFilter("123.456.789-01",["name"],["document"]),'document.eq."12345678901",document.eq."123.456.789-01"');
 assert.equal(pendingCustomerFilter("12345678000123",["name"],["document"]),'document.eq."12345678000123",document.eq."12.345.678/0001-23"');
 assert.equal(pendingCustomerFilter("O'Connor",["name"],["document"]),"name.ilike.\"%O'Connor%\"");
 assert.throws(()=>pendingCustomerFilter("123456789012345",["name"],["document"]),/INVALID_FILTER/);
 assert.throws(()=>pendingCustomerFilter("a\nb",["name"],["document"]),/INVALID_FILTER/);
});
