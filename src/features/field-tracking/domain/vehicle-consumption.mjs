// Consumo real: somente ciclos completos de tanque cheio a tanque cheio.
export function fuelSummary(records,unit="L") {
 const sorted=records.filter(r=>r.kind==="fuel").sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at)||Number(a.odometer_km)-Number(b.odometer_km)||String(a.id).localeCompare(String(b.id)));
 let start=null,previous=null,liters=0,amount=0,km=0,totalLiters=0,totalAmount=0,cycles=0;
 for(const r of sorted){
  const odometer=Number(r.odometer_km),l=Number(unit==="m3"?r.gas_m3:r.liters),cost=Number(r.amount);
  if((unit==="m3"?r.gas_m3==null:r.liters==null)||!Number.isFinite(odometer)||!Number.isFinite(l)||l<=0||!Number.isFinite(cost)||cost<0){start=null;previous=null;continue;}
  if(previous!==null&&odometer<previous){start=null;liters=0;amount=0;}
  previous=odometer;
  if(start!==null){liters+=l;amount+=cost;}
  if(r.full_tank){
    if(start!==null&&odometer>start&&liters>0){km+=odometer-start;totalLiters+=liters;totalAmount+=amount;cycles++;}
    start=odometer;liters=0;amount=0;
  }
 }
 return {cycles,km,liters:totalLiters,kml:totalLiters>0?km/totalLiters:null,fuelCostPerKm:km>0?totalAmount/km:null};
}
