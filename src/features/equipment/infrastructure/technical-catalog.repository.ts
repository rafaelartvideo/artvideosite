import {supabase} from "@/lib/supabase";
export type TechnicalCatalogKind="diagnosis"|"component"|"solution";
export type TechnicalCatalogEntry={id:string;kind:TechnicalCatalogKind;label:string;is_active:boolean;requires_component:boolean;source:"company"|"official"|"generic"};
export type TechnicalCatalogScope={organizationId?:string|null;equipmentTypeId?:string|null;officialEquipmentId?:string|null};
export const technicalCatalogKey=(scope:TechnicalCatalogScope)=>["equipment","technical-catalog",scope.organizationId||null,scope.equipmentTypeId||null,scope.officialEquipmentId||null] as const;
export async function loadTechnicalCatalog(scope:TechnicalCatalogScope):Promise<TechnicalCatalogEntry[]>{
 const {data,error}=await (supabase as any).rpc("list_equipment_technical_catalog_v1",{p_organization_id:scope.organizationId||null,p_equipment_type_id:scope.equipmentTypeId||null,p_catalog_equipment_type_id:scope.officialEquipmentId||null});
 if(error)throw error;return Array.isArray(data)?data:[];
}
export async function saveTechnicalCatalogEntry(scope:TechnicalCatalogScope,entry:{id?:string;kind:TechnicalCatalogKind;label:string;is_active:boolean;requires_component:boolean}){
 const {data,error}=await (supabase as any).rpc("save_equipment_technical_catalog_v1",{p_organization_id:scope.organizationId||null,p_equipment_type_id:scope.equipmentTypeId||null,p_catalog_equipment_type_id:scope.officialEquipmentId||null,p_id:entry.id||null,p_kind:entry.kind,p_label:entry.label.trim(),p_is_active:entry.is_active,p_requires_component:entry.requires_component});
 if(error)throw error;return data;
}
