// Private local cache of the provider's global LID map (not a contact directory).
// It never returns entries other than the requested JIDs.
import { stat, readFile } from "node:fs/promises";
export const isLid = value => typeof value==="string" && /^[0-9]{5,20}@lid$/.test(value);
export const isPhone = value => typeof value==="string" && /^[0-9]{10,15}$/.test(value);
export const MAX_LIDS=50;
export function validLidRequest(account,lids) {
  return isPhone(account) && Array.isArray(lids) && lids.length>0 &&
    lids.length<=MAX_LIDS && lids.every(isLid) && new Set(lids).size===lids.length;
}
export function parseLidMap(value) {
  if(!Array.isArray(value) || value.length>100000)throw Error("lid_snapshot_invalid");
  const map=new Map(), phones=new Set();
  for(const row of value) {
    if(!row || !/^[0-9]{5,20}$/.test(String(row.lid||"")) || typeof row.lid!=="string" || !isPhone(row.pn) ||
       map.has(row.lid+"@lid") || phones.has(row.pn))throw Error("lid_snapshot_invalid");
    map.set(row.lid+"@lid",row.pn+"@s.whatsapp.net");phones.add(row.pn);
  }
  return map;
}
export function createLidResolver(path,{now=Date.now,statFile=stat,read=readFile}={}) {
  let cached;
  return async function resolve(lids) {
    if(!path)throw Error("lid_snapshot_unavailable");
    const info=await statFile(path);
    const age=now()-info.mtimeMs;
    if(!info.isFile() || info.size>8*1024*1024 || !Number.isFinite(age) ||
       age< -10000 || age>360000)throw Error("lid_snapshot_unavailable");
    const key=String(info.ino)+":"+info.mtimeMs+":"+info.size;
    if(cached?.key!==key) {
      const raw=await read(path,"utf8");
      if(Buffer.byteLength(raw)>8*1024*1024)throw Error("lid_snapshot_invalid");
      const after=await statFile(path);
      if(key!==String(after.ino)+":"+after.mtimeMs+":"+after.size)throw Error("lid_snapshot_unavailable");
      cached={key,map:parseLidMap(JSON.parse(raw))};
    }
    return lids.flatMap(lid=>cached.map.has(lid)?[{lid_jid:lid,phone_jid:cached.map.get(lid)}]:[]);
  };
}
