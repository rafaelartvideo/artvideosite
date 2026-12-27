import test from "node:test";
import assert from "node:assert/strict";
import {generateClaudeDraft} from "./claude-draft.mjs";
const config={authorization:{role:"atendimento",mode:"assisted",enabled:true,actorOrg:"a",targetOrg:"a",action:"reply.draft",grantedActions:["reply.draft"]},apiKey:"test-only",model:"configured-model",apiVersion:"2026-10-21",task:"Redigir retorno",contextText:"Contexto fictício"};
test("Claude adapter generates only an approval-required draft",async()=>{
  const result=await generateClaudeDraft({...config,fetchImpl:async(url,init)=>{
    assert.equal(url,"https://api.anthropic.com/v1/messages");
    assert.equal(init.headers["x-api-key"],"test-only");
    assert.equal(JSON.parse(init.body).tools,undefined);
    return new Response(JSON.stringify({content:[{type:"text",text:"Olá!"}],stop_reason:"end_turn",usage:{input_tokens:10,output_tokens:2}}));
  }});
  assert.equal(result.text,"Olá!");assert.equal(result.requiresApproval,true);assert.equal(result.usage.inputTokens,10);
});
test("wrong tenant, missing configuration and denied actions do not contact Claude",async()=>{
  const fetchImpl=async()=>assert.fail("No outbound request permitted");
  await assert.rejects(generateClaudeDraft({...config,fetchImpl,authorization:{...config.authorization,targetOrg:"b"}}));
  await assert.rejects(generateClaudeDraft({...config,fetchImpl,apiKey:""}));
  await assert.rejects(generateClaudeDraft({...config,fetchImpl,authorization:{...config.authorization,action:"message.send"}}));
});
test("refused, paused or cut answers never become drafts",async()=>{
  for(const stop_reason of ["refusal","pause_turn","max_tokens","tool_use","model_context_window_exceeded",undefined]){
    const fetchImpl=async()=>new Response(JSON.stringify({content:[{type:"text",text:"parcial"}],stop_reason}));
    await assert.rejects(generateClaudeDraft({...config,fetchImpl}),/incomplete/);
  }
});
test("provider errors do not expose response bodies",async()=>{
  await assert.rejects(generateClaudeDraft({...config,fetchImpl:async()=>new Response("secret response",{status:429})}),/HTTP 429/);
});
