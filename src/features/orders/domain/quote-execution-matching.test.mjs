import test from "node:test";
import assert from "node:assert/strict";
import { canReuseQuoteExecution, resolveQuoteExecutionMapping } from "./quote-execution-matching.mjs";
const item=(id,title,price)=>({id,item_type:"custom_service",title_snapshot:title,quantity:1,unit_price:price,additional_cost:0,quote_proposal_id:null});
test("diferenças de nome exigem vínculo explícito sem duplicar nem alterar valores",()=>{
 const execution=[item("a","Desinstalação 12000 BTU",300),item("b","Instalação 12000 BTU",400)];
 const quote=[item("x","Desinstalação",300),item("y","Instalação",400)];
 assert.equal(canReuseQuoteExecution(execution,quote),false);
 assert.deepEqual(resolveQuoteExecutionMapping(execution,quote,{0:"a",1:"b"}),["a","b"]);
 assert.equal(resolveQuoteExecutionMapping(execution,quote,{0:"b",1:"a"}),null);
 assert.equal(resolveQuoteExecutionMapping(execution,quote,{0:"a",1:"a"}),null);
 assert.equal(resolveQuoteExecutionMapping([{...execution[0],quote_proposal_id:"other"},execution[1]],quote,{0:"a",1:"b"}),null);
 assert.equal(canReuseQuoteExecution(execution,execution),true);
});
