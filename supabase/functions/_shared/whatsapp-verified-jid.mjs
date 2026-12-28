// Whatsmeow serializes JIDs as strings or User/Server objects.
export function directWhatsAppJid(value) {
  let jid = typeof value === "string" ? value : "";
  if (!jid && value && typeof value === "object" && !Array.isArray(value)) {
    const user=value.User ?? value.user, server=value.Server ?? value.server;
    if(typeof user==="string" && typeof server==="string") jid=user+"@"+server;
  }
  return /^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(jid) ? jid : "";
}
export const validPN = jid => /^[0-9]{10,15}@s\.whatsapp\.net$/.test(jid);
export const validLID = jid => /^[0-9]{5,20}@lid$/.test(jid);

// ChatAlt identifies the peer in either direction; SenderAlt identifies
// the peer only for incoming direct messages. Ignore empty and malformed
// fields; conflicting proof must never become an identity association.
export function verifiedAlternateJid(info, chatJid, isFromMe) {
  const keys=["ChatAlt","chatAlt","chat_alt",...(!isFromMe?["SenderAlt","senderAlt","sender_alt"]:[])];
  const opposite=validLID(chatJid)?validPN:validPN(chatJid)?validLID:()=>false;
  const candidates=[...new Set(keys.map(key=>directWhatsAppJid(info[key])).filter(opposite))];
  return candidates.length===1?candidates[0]:"";
}
