import { useEffect, useState } from "react";

// Indicators mount only when the loading branch stays present for 1200ms.
export const ADMIN_LOADING_DELAY_MS = 1200;
export function useDelayedLoading(delayMs = ADMIN_LOADING_DELAY_MS) {
  const [visible, setVisible] = useState(delayMs <= 0);
  useEffect(() => {
    if (delayMs <= 0) { setVisible(true); return; }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return visible;
}
