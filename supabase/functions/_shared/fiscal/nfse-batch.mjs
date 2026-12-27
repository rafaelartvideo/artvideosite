import {consolidateNfseItems} from "./nfse-consolidation.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ident=v=>typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v)||Number.isSafeInteger(v)&&v>0;
const cents=v=>{if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(String(v)))throw Error("INVALID_AMOUNT");const [a,b=""]=String(v).split(".");return BigInt(a)*100n+BigInt(b.padEnd(2,"0"));};
const fail=()=>{throw Error("FISCAL_NFSE_BATCH_INVALID")};
// A batch partitions the validated source items exactly once. Never combine
// two profile versions, skip a line, or create a zero-value draft.
export function partitionNfseBatch(commercial,groups){
 const items=commercial?.items;
 if(!Array.isArray(items)||items.length<2||items.length>10||!Array.isArray(groups)||groups.length<2||groups.length>items.length)fail();
 const seen=new Set(),ids=new Set(),profiles=new Set();
 const drafts=groups.map(g=>{
  if(!g||!uuid.test(g.draftId||"")||!ident(g.profileId)||!ident(g.profileVersion)||!Array.isArray(g.itemIndexes)||!g.itemIndexes.length)fail();
  const id=g.draftId.toLowerCase(),key=JSON.stringify([String(g.profileId),String(g.profileVersion)]);
  if(ids.has(id)||profiles.has(key))fail();ids.add(id);profiles.add(key);
  const groupItems=g.itemIndexes.map(i=>{if(!Number.isSafeInteger(i)||i<0||i>=items.length||seen.has(i))fail();seen.add(i);return items[i]});
  let total=0n;
  for(const i of groupItems){if(!/^[1-9]\d{0,3}$/.test(i.quantity))fail();const net=cents(i.unit_price)*BigInt(i.quantity)-cents(i.discount);if(net<=0n)fail();total+=net;}
  if(total>99999999999n)fail();
  // Check that this group can be represented in a single DPS before saving.
  consolidateNfseItems(groupItems);
  return {id,profileId:g.profileId,profileVersion:g.profileVersion,commercial:{...commercial,items:groupItems},total:Number(total)};
 });
 if(seen.size!==items.length)fail();
 return drafts;
}
