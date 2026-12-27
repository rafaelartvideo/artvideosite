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

export type ConfiguredIdentifier = { fieldId:string; value:string };
export function configuredEquipmentIdentifiers(links:import("@/features/equipment/domain/equipment").EquipmentTypeTechnicalField[],values:Record<string,unknown>):ConfiguredIdentifier[]{
  return links.filter(link=>link.is_identifier&&link.technical_field?.is_active!==false&&link.technical_field?.field_key!=="numero_serie")
    .map(link=>({fieldId:link.technical_field_id,value:identifiableSerial(values[link.technical_field_id]),key:link.technical_field?.field_key})).filter(item=>item.value&&(item.key!=="imei"||/^\d{15}$/.test(item.value))).map(({fieldId,value})=>({fieldId,value}));
}
export async function findConfiguredEquipmentMatches(organizationId:string,customerId:string,identifiers:ConfiguredIdentifier[],checkWarranty=true):Promise<{active:ActiveEquipmentOrder|null;warranty:ActiveEquipmentWarranty|null}>{
  let warranty:ActiveEquipmentWarranty|null=null;
  for(const identifier of identifiers){
    const {data,error}=await (supabase as any).rpc("find_active_equipment_identifier_v1",{
      p_organization_id:organizationId,p_customer_id:customerId,p_field_id:identifier.fieldId,p_value:identifier.value,p_check_warranty:checkWarranty
    });
    if(error)throw error;
    if(data?.active)return {active:data.active,warranty:null};
    warranty??=data?.warranty??null;
  }
  return {active:null,warranty};
}
