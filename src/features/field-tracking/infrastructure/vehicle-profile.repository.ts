import {supabase} from "@/lib/supabase";
import {prepareEvidencePhoto} from "./logistics-evidence.repository";
import type {Vehicle} from "./logistics.repository";
export type VehicleType="car"|"motorcycle"|"van"|"pickup"|"truck"|"utility";
export type VehicleProfile={owner_driver_id?:string|null;name:string;plate:string;capacity_kg:number|null;capacity_m3:number|null;vehicle_type:VehicleType;brand:string|null;model:string|null;model_year:number|null;color_hex:string;color_name:string|null;gnv_capacity_m3:number|null;gnv_urban_kmm3:number|null;gnv_highway_kmm3:number|null;registration_pending?:boolean;registration_photos?:string[];fuel_type:string|null;tank_liters:number|null;urban_kml:number|null;highway_kml:number|null;baseline_odometer_km:number|null;availability:"available"|"maintenance"|"unavailable";is_active:boolean;licensing_due:string|null;insurance_due:string|null;maintenance_due:string|null;maintenance_due_km:number|null;notes:string|null;renavam:string|null;chassis:string|null};
export type VehicleRecord={id:string;kind:"fuel"|"preventive"|"corrective"|"other";occurred_at:string;odometer_km:number;amount:number;liters:number|null;gas_m3?:number|null;full_tank:boolean;description:string;supplier:string|null};
export type VehicleFile={path:string;created_at:string};
export const profileFields="id,owner_driver_id,name,plate,capacity_kg,capacity_m3,is_active,vehicle_type,brand,model,model_year,color_hex,color_name,gnv_capacity_m3,gnv_urban_kmm3,gnv_highway_kmm3,registration_pending,registration_photos,fuel_type,tank_liters,urban_kml,highway_kml,baseline_odometer_km,availability,licensing_due,insurance_due,maintenance_due,maintenance_due_km,notes,renavam,chassis";
export async function vehicleProfile(org:string,id:string):Promise<Vehicle&VehicleProfile>{
 const {data,error}=await supabase.from("logistics_vehicles").select(profileFields).eq("organization_id",org).eq("id",id).single();if(error)throw error;return data as Vehicle&VehicleProfile;
}
export async function saveVehicleProfile(org:string,id:string|null,input:VehicleProfile){
 const q=id?supabase.from("logistics_vehicles").update(input).eq("organization_id",org).eq("id",id):supabase.from("logistics_vehicles").insert({...input,organization_id:org});
 const {data,error}=await q.select("id").single();if(error)throw error;return data.id as string;
}
export async function listVehicleRecords(org:string,id:string):Promise<VehicleRecord[]>{
 const {data,error}=await supabase.from("logistics_vehicle_records").select("id,kind,occurred_at,odometer_km,amount,liters,gas_m3,full_tank,description,supplier").eq("organization_id",org).eq("vehicle_id",id).order("occurred_at",{ascending:false}).order("id",{ascending:false}).limit(201);
 if(error)throw error;return (data??[]) as VehicleRecord[];
}
export async function addVehicleRecord(org:string,id:string,record:Omit<VehicleRecord,"id">){
 const {error}=await supabase.from("logistics_vehicle_records").insert({...record,organization_id:org,vehicle_id:id});if(error)throw error;
}
export async function vehicleOdometer(org:string,id:string){
 const {data,error}=await supabase.from("logistics_shifts").select("final_odometer_km,initial_odometer_km").eq("organization_id",org).eq("vehicle_id",id).or("initial_odometer_km.not.is.null,final_odometer_km.not.is.null").order("started_at",{ascending:false}).limit(1).maybeSingle();if(error)throw error;const value=data?.final_odometer_km??data?.initial_odometer_km;return value==null?null:Number(value);
}
const bucket="logistics-vehicle-files";
export async function listVehicleFiles(org:string,id:string):Promise<VehicleFile[]>{
 const {data,error}=await supabase.rpc("list_vehicle_files",{p_org:org,p_vehicle:id});if(error)throw error;return (data??[]) as VehicleFile[];
}
export async function vehicleFileUrls(paths:string[]):Promise<Record<string,string>>{
 if(!paths.length)return {};const {data,error}=await supabase.storage.from(bucket).createSignedUrls(paths,300);if(error)throw error;return Object.fromEntries((data??[]).filter(r=>r.path&&r.signedUrl&&!r.error).map(r=>[r.path!,r.signedUrl!]));
}
export async function vehicleFileUrl(path:string){const {data,error}=await supabase.storage.from(bucket).createSignedUrl(path,300);if(error||!data?.signedUrl)throw error??Error("Arquivo indisponível.");return data.signedUrl;}
export async function addVehicleFile(org:string,id:string,kind:string,file:File){
 const pdf=file.type==="application/pdf";
 if(pdf&&!["document","receipt"].includes(kind))throw Error("PDF permitido somente para documentos e comprovantes.");
 const blob=pdf?file:await prepareEvidencePhoto(file);if(blob.size<=0||blob.size>5242880)throw Error("Arquivo deve ter até 5 MB.");
 const {data,error}=await supabase.auth.getUser();if(error||!data.user)throw Error("Sessão indisponível.");
 const path=[org,id,data.user.id,kind+"-"+crypto.randomUUID()+(pdf?".pdf":".jpg")].join("/");
 const upload=await supabase.storage.from(bucket).upload(path,blob,{upsert:false,contentType:blob.type,cacheControl:"60"});if(upload.error)throw upload.error;return path;
}
