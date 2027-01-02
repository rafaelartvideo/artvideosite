import { useSyncExternalStore } from "react";

// Match the CRM's desktop-window controls, including landscape touch tablets.
export const COMPACT_WHATSAPP_MEDIA = "(max-width: 1023px), (pointer: coarse)";

function subscribe(callback: () => void) {
  const media = window.matchMedia(COMPACT_WHATSAPP_MEDIA);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function snapshot() {
  return typeof window !== "undefined" && window.matchMedia(COMPACT_WHATSAPP_MEDIA).matches;
}
export function useCompactWhatsAppLayout() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
