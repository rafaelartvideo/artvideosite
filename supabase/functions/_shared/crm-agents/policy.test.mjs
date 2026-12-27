import test from "node:test";
import assert from "node:assert/strict";
import {decideAgentAction, automationDedupeKey,canPrepareCampaign} from "./policy.mjs";
const ctx={role:"atendimento",mode:"autonomous",enabled:true,actorOrg:"org-a",targetOrg:"org-a",grantedActions:["order.read","reply.draft","message.send"]};
test("read requires matching tenant and permissions",()=>{
  assert.deepEqual(decideAgentAction({...ctx,action:"order.read"}),{allowed:true,execution:"read"});
  assert.equal(decideAgentAction({...ctx,targetOrg:"org-b",action:"order.read"}).allowed,false);
  assert.equal(decideAgentAction({...ctx,grantedActions:[],action:"order.read"}).allowed,false);
});
test("autonomous mode cannot send or mutate",()=>{
  assert.equal(decideAgentAction({...ctx,action:"message.send"}).allowed,false);
  assert.equal(decideAgentAction({...ctx,action:"reply.draft"}).requiresApproval,true);
  assert.equal(decideAgentAction({...ctx,role:"marketing",action:"order.read"}).allowed,false);
});
test("disabled agents and unknown roles fail closed",()=>{
  assert.equal(decideAgentAction({...ctx,enabled:false,action:"order.read"}).allowed,false);
  assert.equal(decideAgentAction({...ctx,role:"__proto__",action:"order.read"}).allowed,false);
});
test("automation keys are tenant-scoped and reject missing identity",()=>{
  const a={organizationId:"a",ruleId:"r",eventId:"e"};
  assert.equal(automationDedupeKey(a),automationDedupeKey({...a}));
  assert.notEqual(automationDedupeKey(a),automationDedupeKey({...a,organizationId:"b"}));
  assert.throws(()=>automationDedupeKey({...a,eventId:""}));
});
test("campaigns require official channel, affirmative consent, no opt-out and approval",()=>{
  const input={officialChannel:true,consent:true,unsubscribed:false,approved:true,enabled:true};
  assert.equal(canPrepareCampaign(input),true);
  for(const key of ["officialChannel","consent","approved","enabled"])assert.equal(canPrepareCampaign({...input,[key]:false}),false);
  assert.equal(canPrepareCampaign({...input,unsubscribed:true}),false);
  assert.equal(canPrepareCampaign({...input,unsubscribed:undefined}),false);
});
