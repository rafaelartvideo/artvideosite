// Validate only exact provider-proven pairs, never normalize the ninth digit.
export function verifiedStorePairs(matches,requested) {
  if(!Array.isArray(matches) || matches.length>requested.length)throw Error("lid_store_invalid");
  const lids=new Set(), phones=new Set(), allowed=new Set(requested);
  for(const pair of matches) {
    if(!pair || !allowed.has(pair.lid_jid) || lids.has(pair.lid_jid) ||
       typeof pair.phone_jid!=="string" || !/^[0-9]{10,15}@s\.whatsapp\.net$/.test(pair.phone_jid) ||
       phones.has(pair.phone_jid))throw Error("lid_store_invalid");
    lids.add(pair.lid_jid);phones.add(pair.phone_jid);
  }
  return matches.map(({lid_jid,phone_jid})=>({lid_jid,phone_jid}));
}
export function pendingLidPage(contacts,conversations,limit=50) {
  const all=[...new Set([...contacts,...conversations].map(row=>row.chat_jid)
    .filter(jid=>typeof jid==="string" && /^[0-9]{5,20}@lid$/.test(jid)))].sort();
  const lids=all.slice(0,limit);
  return {lids,next_cursor:lids.length===limit?lids[lids.length-1]:""};
}
