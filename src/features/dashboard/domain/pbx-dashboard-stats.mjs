const countKeys=["inbound","inbound_answered","outbound","outbound_answered","returned"];

export function formatPbxAverage(seconds){
 if(seconds==null)return "—";
 const s=Math.max(0,Math.round(seconds));
 return Math.floor(s/60)+"min "+String(s%60).padStart(2,"0")+"s";
}

// Calendar dates are supplied by the database in the PBX business timezone.
// UTC date arithmetic here avoids shifting a bucket with the browser timezone.
export function aggregatePbxPeriods(days,period){
 const groups=new Map();
 for(const day of days){
  const date=new Date(day.day+"T00:00:00Z");
  if(period==="week")date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
  if(period==="month")date.setUTCDate(1);
  const key=date.toISOString().slice(0,10);
  const label=period==="month"?key.slice(5)+"/"+key.slice(0,4):key.slice(8,10)+"/"+key.slice(5,7)+"/"+key.slice(2,4);
  const row=groups.get(key)??{key,label,inbound:0,inbound_answered:0,outbound:0,outbound_answered:0,returned:0};
  for(const metric of countKeys)row[metric]+=day[metric];
  groups.set(key,row);
 }
 return [...groups.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
