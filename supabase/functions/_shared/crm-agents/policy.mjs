// Server-side policy foundation. No provider or channel may bypass this decision.
export const AGENT_ROLES = Object.freeze({
  atendimento: ["customer.read", "order.read", "knowledge.read", "reply.draft", "handoff.request"],
  telefonia: ["customer.read", "order.read", "knowledge.read", "reply.draft", "handoff.request"],
  comercial: ["customer.read", "lead.read", "opportunity.read", "reply.draft", "activity.propose"],
  marketing: ["segment.read", "campaign.draft"],
  pos_venda: ["customer.read", "order.read", "reply.draft", "activity.propose"],
  cobranca: ["receivable.read", "reply.draft", "activity.propose"],
  tecnico: ["order.read", "knowledge.read", "reply.draft", "handoff.request"],
  gerencial: ["report.read", "activity.propose"],
  supervisor: ["report.read", "handoff.request", "activity.propose"],
});
const READ = new Set(["customer.read","order.read","knowledge.read","lead.read","opportunity.read","segment.read","receivable.read","report.read"]);
const DRAFT = new Set(["reply.draft","campaign.draft","activity.propose","handoff.request"]);
const MODES = new Set(["assisted","supervised","autonomous"]);
// actorOrg, targetOrg, enabled and grantedActions must come from authenticated server state,
// never model output or client-supplied permission flags. The returned decision only authorizes
// read/draft operations in this first phase. No live sending, financial or fiscal mutations.
export function decideAgentAction({role,mode,enabled,actorOrg,targetOrg,action,grantedActions} = {}) {
  if (enabled !== true || !actorOrg || actorOrg !== targetOrg) return {allowed:false,reason:"tenant_or_disabled"};
  if (!MODES.has(mode) || !Object.hasOwn(AGENT_ROLES,role) || !AGENT_ROLES[role].includes(action)) return {allowed:false,reason:"role_or_mode"};
  if (!Array.isArray(grantedActions) || !grantedActions.includes(action)) return {allowed:false,reason:"permission"};
  if (READ.has(action)) return {allowed:true,execution:"read"};
  if (DRAFT.has(action)) return {allowed:true,execution:"draft_only",requiresApproval:true};
  return {allowed:false,reason:"not_implemented"};
}
export function automationDedupeKey({organizationId,ruleId,eventId} = {}) {
  const parts=[organizationId,ruleId,eventId];
  if (parts.some(p=>typeof p!=="string"||!p.trim())) throw new TypeError("Invalid automation identity");
  return JSON.stringify(parts);
}
// This gate is for future dispatch integration, not itself a sender. Explicit opt-in,
// human approval and an official channel are mandatory for the initial rollout.
export function canPrepareCampaign({officialChannel,consent,unsubscribed,approved,enabled}={}) {
  return enabled===true && officialChannel===true && consent===true && unsubscribed===false && approved===true;
}
