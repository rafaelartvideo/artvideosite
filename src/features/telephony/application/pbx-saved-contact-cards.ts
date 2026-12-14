import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatPbxNumber } from "../domain/pbx-display";

export type PbxSavedContactCard = { name: string | null; avatarUrl: string | null; source: "crm" | "pbx" | "whatsapp" | null };
type CacheEntry = { value: PbxSavedContactCard; expiresAt: number };
type EndpointResponse = {
  success?: boolean;
  contacts?: { number?: string; name?: string | null; source?: "crm" | "pbx" | "whatsapp" | null; avatar_url?: string | null }[];
};

const CACHE_FOUND_MS = 15 * 60 * 1000; // Well below the private Storage signed URL TTL.
const CACHE_MISSING_MS = 60 * 1000;

/** Only Brazilian external numbers, never ramals, can map to CRM / WhatsApp contacts. */
export function pbxContactPhoneKey(raw: string): string {
  let digits = String(raw || "").replace(/\D/g, "");
  // Asterisk/PSTN may prepend a single trunk 0 to a national number.
  if (/^0(?:55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$/.test(digits)) digits = digits.slice(1);
  if (/^55[1-9][0-9]{9,10}$/.test(digits)) return digits;
  if (/^[1-9][0-9]{9,10}$/.test(digits)) return "55" + digits;
  return "";
}

export function usePbxSavedContactCards(
  organizationId: string | null, enabled: boolean, numbers: string[], revision = 0,
): Record<string, PbxSavedContactCard> {
  const cache = useRef(new Map<string, CacheEntry>());
  const cacheOrg = useRef(organizationId);
  const cacheRevision = useRef(revision);
  const [cards, setCards] = useState<Record<string, PbxSavedContactCard>>({});
  const [refreshTick,setRefreshTick]=useState(0);
  const keys = Array.from(new Set(numbers.map(pbxContactPhoneKey).filter(Boolean))).sort().join("|");

  // A contact that stays selected must not retain a missing/expired avatar forever.
  // Only refresh stored contact cards while the workspace is visible, never WuzAPI.
  useEffect(()=>{
    if(!organizationId||!enabled||!keys)return;
    const refresh=()=>{if(document.visibilityState==="visible")setRefreshTick(t=>t+1);};
    const timer=window.setInterval(refresh,5*60_000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",refresh);};
  },[organizationId,enabled,keys]);

  useEffect(() => {
    if (cacheOrg.current !== organizationId || cacheRevision.current !== revision) {
      cacheRevision.current = revision;
      cacheOrg.current = organizationId;
      cache.current.clear();
      setCards({});
    }
    if (!organizationId || !enabled || !keys) return;
    const controller = new AbortController();
    const wanted = keys.split("|");
    const now = Date.now();
    const fresh = wanted.filter(key => !cache.current.get(key) || cache.current.get(key)!.expiresAt <= now);
    const fromCache = Object.fromEntries(wanted.flatMap(key => {
      const found = cache.current.get(key);
      return found && found.expiresAt > now ? [[key, found.value]] : [];
    }));
    setCards(old => ({ ...old, ...fromCache }));
    if (!fresh.length) return () => controller.abort();

    const batches=Array.from({length:Math.ceil(fresh.length/12)},(_,i)=>fresh.slice(i*12,(i+1)*12));
    void (async()=>{
      // Requests remain bounded and only uncached numbers are fetched as pages appear.
      const contacts:NonNullable<EndpointResponse["contacts"]>=[];
      for(const batch of batches){
        if(controller.signal.aborted)return;
        const {data,error}=await supabase.functions.invoke<EndpointResponse>("union-pbx-contact-cards",{
          body:{organization_id:organizationId,numbers:batch},signal:controller.signal,
        });
        if(error||!data?.success||!Array.isArray(data.contacts))throw new Error("Consulta de contatos indisponível.");
        contacts.push(...data.contacts);
      }
      return contacts;
    })().then(contacts => {
      if (controller.signal.aborted || !contacts) return;
      const byKey = new Map(contacts.map(row => [pbxContactPhoneKey(row.number || ""), row]));
      const updates: Record<string, PbxSavedContactCard> = {};
      for (const key of fresh) {
        const row = byKey.get(key);
        const identity = { name: row?.name===key ? formatPbxNumber(key) : row?.name || null, avatarUrl: row?.avatar_url || null, source: row?.source || null };
        cache.current.set(key, { value: identity, expiresAt: Date.now() + (row?.avatar_url ? CACHE_FOUND_MS : CACHE_MISSING_MS) });
        updates[key] = identity;
      }
      setCards(old => ({ ...old, ...updates }));
    }).catch(() => {
      if (controller.signal.aborted) return;
      // Avoid retry storms when the optional cache service is unavailable.
      for (const key of fresh) cache.current.set(key, { value: { name: null, avatarUrl: null, source: null }, expiresAt: Date.now() + 60_000 });
    });
    return () => controller.abort();
  }, [organizationId, enabled, keys, revision, refreshTick]);
  return cacheOrg.current === organizationId && cacheRevision.current === revision ? cards : {};
}
