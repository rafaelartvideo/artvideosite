import { useEffect } from "react";
import { LEGACY_ORGANIZATION_CHANGED_EVENT, ORGANIZATION_CHANGED_EVENT } from "@/lib/platform-identifiers";
import { releaseUniContext } from "../domain/uni-context-release.mjs";
import { invokeUni } from "../infrastructure/uni-client";

/** Ao trocar de empresa, o servidor encerra a voz e cancela as prévias do Uni deixadas na anterior. */
export function useUniContextRelease(){
 useEffect(()=>releaseUniContext(window,[ORGANIZATION_CHANGED_EVENT,LEGACY_ORGANIZATION_CHANGED_EVENT],
  organizationId=>invokeUni({action:"uni_context_release",organization_id:organizationId})),[]);
}
