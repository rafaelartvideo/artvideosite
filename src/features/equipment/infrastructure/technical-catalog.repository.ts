import {isInvalidTechnicalDefect} from "../domain/technical-catalog-text.mjs";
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
 if(entry.kind==="diagnosis"&&entry.is_active&&isInvalidTechnicalDefect(entry.label))throw new Error("Informe o defeito constatado, não a ação de reparo.");
 const {data,error}=await (supabase as any).rpc("save_equipment_technical_catalog_v1",{p_organization_id:scope.organizationId||null,p_equipment_type_id:scope.equipmentTypeId||null,p_catalog_equipment_type_id:scope.officialEquipmentId||null,p_id:entry.id||null,p_kind:entry.kind,p_label:entry.label.trim(),p_is_active:entry.is_active,p_requires_component:entry.requires_component});
 if(error)throw error;return data;
}
export type TechnicalRelation={id:string;component_id:string;diagnosis_id:string;solution_id:string;is_active:boolean;source:TechnicalCatalogEntry["source"]};
export const technicalRelationsKey=(scope:TechnicalCatalogScope)=>[...technicalCatalogKey(scope),"relations"] as const;
export async function loadTechnicalRelations(scope:TechnicalCatalogScope):Promise<TechnicalRelation[]>{
 const {data,error}=await (supabase as any).rpc("list_equipment_technical_relations_v1",{p_organization_id:scope.organizationId||null,p_equipment_type_id:scope.equipmentTypeId||null,p_catalog_equipment_type_id:scope.officialEquipmentId||null});
 if(error)throw error;return Array.isArray(data)?data:[];
}
export async function saveTechnicalRelation(scope:TechnicalCatalogScope,relation:Pick<TechnicalRelation,"component_id"|"diagnosis_id"|"solution_id"|"is_active">){
 const {data,error}=await (supabase as any).rpc("save_equipment_technical_relation_v1",{p_organization_id:scope.organizationId||null,p_equipment_type_id:scope.equipmentTypeId||null,p_catalog_equipment_type_id:scope.officialEquipmentId||null,p_component_id:relation.component_id,p_diagnosis_id:relation.diagnosis_id,p_solution_id:relation.solution_id,p_is_active:relation.is_active});
 if(error)throw error;return data;
}

export async function saveCustomTechnicalOption(scope:TechnicalCatalogScope,kind:TechnicalCatalogKind,label:string,component:string,defect:string):Promise<string>{
 if(kind==="diagnosis"&&isInvalidTechnicalDefect(label))throw new Error("Informe o defeito constatado, não a ação de reparo.");
 const {data,error}=await (supabase as any).rpc("save_custom_equipment_technical_option_v1",{p_organization_id:scope.organizationId||null,p_equipment_type_id:scope.equipmentTypeId||null,p_kind:kind,p_label:label.trim(),p_component:component||null,p_defect:defect||null});
 if(error)throw error;
 if(typeof data!=="string"||!data)throw new Error("Não foi possível cadastrar a opção técnica.");
 return data;
}
