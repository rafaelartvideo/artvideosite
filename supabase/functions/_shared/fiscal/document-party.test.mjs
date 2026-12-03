import test from "node:test";
import assert from "node:assert/strict";
import {classifyDocument} from "./document-party.mjs";
const company="12345678000199",third="98765432000188";
const key=(cnpj,model="55")=>"262612"+cnpj+model+"001"+"000000001"+"1"+"12345678"+"1";
test("own NF-e and NFC-e are issued",()=>{
 assert.equal(classifyDocument({model:"nfe",company,key:key(company)}),"issued");
 assert.equal(classifyDocument({model:"nfce",company,key:key(company,"65")}),"issued");
});
test("third-party key alone is not evidence of receipt",()=>{
 assert.equal(classifyDocument({model:"nfe",company,key:key(third)}),"unknown");
 assert.equal(classifyDocument({model:"nfe",company,key:key(third),recipient:company}),"received");
});
test("service invoices depend on prestador and tomador",()=>{
 assert.equal(classifyDocument({model:"nfse",company,issuer:company,recipient:third}),"issued");
 assert.equal(classifyDocument({model:"nfse",company,issuer:third,recipient:company}),"received");
 assert.equal(classifyDocument({model:"nfse",company,issuer:company,recipient:company}),"both");
 assert.equal(classifyDocument({model:"nfse",company,issuer:third,recipient:"11111111000111"}),"other");
});
test("conflicting key and issuer fails closed, and events stay separate",()=>{
 assert.equal(classifyDocument({model:"nfe",company,issuer:third,key:key(company),recipient:company}),"unknown");
 assert.equal(classifyDocument({model:"eventonfe",company,key:key(company)}),"other");
});
