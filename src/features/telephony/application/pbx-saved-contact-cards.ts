import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { formatPbxNumber } from "../domain/pbx-display";

export type PbxSavedContactCard = { name: string | null; avatarUrl: string | null; source: "crm" | "pbx" | "whatsapp" | null };
type CacheEntry = { value: PbxSavedContactCard; expiresAt: number };
type EndpointResponse = {
  success?: boolean;
  contacts?: { number?: string; name?: string | null; source?: "crm" | "pbx" | "whatsapp" | null; avatar_url?: string | null }[];
};

const CACHE_FOUND_MS = 15 * 60 * 1000; // Well below the private Storage signed URL TTL.
const CACHE_MISSING_MS = 15 * 60 * 1000; // A confirmed missing photo is a cached result too.
const CACHE_ERROR_MS = 60 * 1000;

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
  const {user}=useAuth();
  const cacheUser=useRef(user?.id);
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
    if (cacheOrg.current !== organizationId || cacheRevision.current !== revision || cacheUser.current!==user?.id) {
      cacheUser.current=user?.id;
      cacheRevision.current = revision;
      cacheOrg.current = organizationId;
      cache.current.clear();
      setCards({});
    }
    if (!organizationId || !user?.id || !enabled || !keys || document.visibilityState==="hidden") return;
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
      // Commit each completed batch immediately so scrolling never discards successful requests.
      for(const batch of batches){
        if(controller.signal.aborted||document.visibilityState==="hidden")return;
        try{
          const {data,error}=await supabase.functions.invoke<EndpointResponse>("union-pbx-contact-cards",{
            body:{organization_id:organizationId,numbers:batch},signal:controller.signal,
          });
          if(controller.signal.aborted)return;
          if(error||!data?.success||!Array.isArray(data.contacts))throw new Error("Consulta de contatos indisponível.");
          const byKey=new Map(data.contacts.map(row=>[pbxContactPhoneKey(row.number||""),row]));
          const updates:Record<string,PbxSavedContactCard>={};
          for(const key of batch){
            const row=byKey.get(key);
            const identity={name:row?.name===key?formatPbxNumber(key):row?.name||null,avatarUrl:row?.avatar_url||null,source:row?.source||null};
            cache.current.set(key,{value:identity,expiresAt:Date.now()+(row?.avatar_url?CACHE_FOUND_MS:CACHE_MISSING_MS)});
            updates[key]=identity;
          }
          setCards(old=>({...old,...updates}));
        }catch{
          if(controller.signal.aborted)return;
          // Short negative cache prevents repeated requests during an outage.
          for(const key of batch)cache.current.set(key,{value:{name:null,avatarUrl:null,source:null},expiresAt:Date.now()+CACHE_ERROR_MS});
        }
      }
    })();
    return () => controller.abort();
  }, [organizationId, user?.id, enabled, keys, revision, refreshTick]);
  return cacheOrg.current === organizationId && cacheRevision.current === revision && cacheUser.current===user?.id ? cards : {};
}
