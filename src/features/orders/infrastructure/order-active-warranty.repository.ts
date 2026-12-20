import { supabase } from "@/lib/supabase";

export type ActiveEquipmentWarranty = { id:string; os_number:string; expires_at:string; active_order_id:string|null };

export function identifiableSerial(value:unknown) {
  const serial=String(value??"").trim().toUpperCase();
  return serial.length>=2 && serial.length<=200 && !["NÃO INFORMADO","NAO INFORMADO","SEM SÉRIE","SEM SERIE","N/A","N/D","-","0"].includes(serial) ? serial : "";
}

export async function findActiveEquipmentWarranty(organizationId:string,customerId:string,serialNumber:string):Promise<ActiveEquipmentWarranty|null> {
  const serial=identifiableSerial(serialNumber);
  if(!organizationId||!customerId||!serial)return null;
  const {data,error}=await supabase.rpc("find_active_equipment_warranty_v1",{
    p_organization_id:organizationId,p_customer_id:customerId,p_serial_number:serial
  });
  if(error)throw error;
  return data as ActiveEquipmentWarranty|null;
}

export type ActiveEquipmentOrder = {id:string;os_number:string};
export async function findActiveEquipmentOrder(organizationId:string,customerId:string,serialNumber:string):Promise<ActiveEquipmentOrder|null> {
  const serial=identifiableSerial(serialNumber);
  if(!organizationId||!customerId||!serial)return null;
  const {data,error}=await (supabase as any).rpc("find_active_equipment_order_v1",{
    p_organization_id:organizationId,p_customer_id:customerId,p_serial_number:serial
  });
  if(error)throw error;
  return data as ActiveEquipmentOrder|null;
}
