const ident=v=>typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v)||Number.isSafeInteger(v)&&v>0;
export function verifiedPreference(row,options,model,sessionRevision){
 const active=row&&row.session_revision===sessionRevision;
 const profile=active&&ident(row.profile_id)&&ident(row.profile_version)&&options?.profiles?.some(p=>p.model===model&&p.id===row.profile_id&&p.version===row.profile_version)?{id:row.profile_id,version:row.profile_version}:null;
 const series=active&&options?.ready===true&&Array.isArray(options.series)&&options.series.includes(row.series)?row.series:null;
 return {profile,series,reviewRequired:!!row&&(!active||row.profile_id!=null&&!profile||row.series!=null&&!series)};
}
export function validatePreference(body,options){
 const {profileId,profileVersion,series}=body;
 if(body.confirm!==true||!([1,2].includes(body.environment))||!["55","65","NFSE"].includes(body.model))throw Error("INVALID_FIELD");
 const empty=profileId==null&&profileVersion==null;
 if(!empty&&(!ident(profileId)||!ident(profileVersion)||!options.profiles.some(p=>p.model===body.model&&p.id===profileId&&p.version===profileVersion)))throw Error("PROFILE_OR_SERIES_UNVERIFIED");
 if(series!==null&&(typeof series!=="string"||!/^\d{1,3}$/.test(series)||!options.ready||!options.series.includes(series)))throw Error("PROFILE_OR_SERIES_UNVERIFIED");
 return {profile_id:empty?null:profileId,profile_version:empty?null:profileVersion,series};
}
