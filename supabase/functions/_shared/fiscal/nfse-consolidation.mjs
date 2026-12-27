// A DPS has one service classification. Consolidate only after the caller
// has resolved a single profile; never change tax codes or round money.
const fail=()=>{throw Error("FISCAL_NFSE_CONSOLIDATION_REQUIRED")};
const cents=v=>{const s=String(v);if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(s))fail();const [a,b=""]=s.split(".");return BigInt(a)*100n+BigInt(b.padEnd(2,"0"));};
const decimal=v=>v/100n+"."+String(v%100n).padStart(2,"0");
export function consolidateNfseItems(items){
 if(!Array.isArray(items)||!items.length)fail();
 if(items.length===1)return items;
 let gross=0n,discount=0n;
 const parts=items.map(i=>{
  if(!i||Object.keys(i).some(k=>!["description","quantity","unit_price","discount"].includes(k)))fail();
  const q=String(i.quantity),description=String(i.description??"").trim();
  if(!/^[1-9]\d{0,5}$/.test(q)||!description)fail();
  const amount=cents(i.unit_price)*BigInt(q),d=cents(i.discount??"0");
  if(amount<=0n||d>=amount)fail();
  gross+=amount;discount+=d;
  return q+" x "+description+" (R$ "+decimal(amount-d).replace(".",",")+")";
 });
 const description=parts.join("; ");
 // Respect the existing conservative per-service limit, without truncation.
 if([...description].length>500||gross>99999999999n)fail();
 return [{description,quantity:"1",unit_price:decimal(gross),discount:decimal(discount)}];
}
