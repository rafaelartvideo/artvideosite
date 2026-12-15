import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {orderNeedsServiceAddress,completeServiceAddress,pickupPeriod,initialAutomaticSituation} from "./order-automatic-flow.mjs";
const read=p=>readFileSync(p,"utf8");
test("entrega pelo cliente não exige endereço operacional",()=>{
 assert.equal(orderNeedsServiceAddress({order_type:"external",order_intake_mode:"dropoff"}),false);
 assert.equal(orderNeedsServiceAddress({order_type:"external",order_intake_mode:"pickup"}),true);
 assert.equal(orderNeedsServiceAddress({order_type:"external",order_intake_mode:"onsite"}),true);
 assert.equal(orderNeedsServiceAddress({order_type:"internal"}),false);
 assert.equal(initialAutomaticSituation({order_type:"external",order_intake_mode:""}).key,null);
 assert.equal(completeServiceAddress({zip_code:"49000-000",state:"SE",city:"Aracaju",street:"Rua A",number:"10"}),true);
 assert.equal(completeServiceAddress({zip_code:"49000-000",city:"Aracaju"}),false);
});
test("data e hora separadas são combinadas sem inventar horários",()=>{
 assert.deepEqual(pickupPeriod({}),{requested:false,start:"",end:""});
 assert.deepEqual(pickupPeriod({pickup_start_date:"2026-12-16"}),{requested:true,start:"",end:""});
 assert.deepEqual(pickupPeriod({pickup_start_date:"2026-12-16",pickup_start_time:"08:30",pickup_end_date:"2026-12-17",pickup_end_time:"10:00"}),{requested:true,start:"2026-12-16T08:30",end:"2026-12-17T10:00"});
});
test("cadastro rápido mantém nomes digitados e seleções válidas",()=>{
 const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
 const modal=read("src/features/orders/presentation/OrderWorkflowModals.tsx");
 const quick=read("src/features/orders/presentation/OrderQuickCreateModals.tsx");
 assert.match(equipment,/onSearchTextChange=\{value=>upF\("equipment_model_search",value\)\}/);
 assert.match(modal,/initialBrandName=\{form\.equipment_brand_search\.trim\(\)/);
 assert.match(modal,/initialModelName=\{form\.equipment_model_search\.trim\(\)/);
 assert.match(quick,/useState\(initialModel\?\.id \|\| ""\)/);
});