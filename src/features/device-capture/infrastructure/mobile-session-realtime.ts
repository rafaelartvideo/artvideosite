import { supabase } from "@/lib/supabase";
import { createPresencePublisher } from "@/lib/realtime-presence";

export type MobileSessionRealtimeRow = {
  id: string;
  status?: string | null;
  expires_at?: string | null;
  connected_at?: string | null;
  last_seen_at?: string | null;
  order_updated_at?: string | null;
  product_photo_count?: number | null;
  product_has_cover?: boolean | null;
  equipment_type_id?: string | null;
};

export function subscribeMobileSessionRealtime({
  sessionId,
  presenceRole,
  onMobilePresenceChange,
  onSessionChange,
  onEventInsert,
  onPhotoRemovalRequested,
  onReady,
}: {
  sessionId: string;
  presenceRole?: "desktop" | "mobile";
  onMobilePresenceChange?: (connected: boolean) => void;
  onSessionChange?: (row: MobileSessionRealtimeRow) => void;
  onEventInsert?: () => void;
  onPhotoRemovalRequested?: () => void;
  onReady?: () => void;
}) {
  // The desktop only observes mobile presence; publishing its own state is unnecessary.
  const presenceKey = presenceRole === "mobile"
    ? `${presenceRole}:${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`
    : undefined;
  let channel = supabase.channel(
    `mobile-session-realtime:${sessionId}`,
    presenceKey ? { config: { presence: { key: presenceKey } } } : undefined,
  );

  if (onSessionChange) {
    channel = channel.on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "device_capture_sessions",
        filter: `id=eq.${sessionId}`,
      },
      payload => onSessionChange((payload.new || {}) as MobileSessionRealtimeRow),
    );
  }

  if (onEventInsert) {
    channel = channel.on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "device_capture_events",
        filter: `session_id=eq.${sessionId}`,
      },
      () => onEventInsert(),
    );
  }

  if (onPhotoRemovalRequested) {
    channel = channel.on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "device_capture_events",
      filter: `session_id=eq.${sessionId}`,
    }, payload => {
      if (payload.new?.quote_remove_requested === true) onPhotoRemovalRequested();
    });
  }

  if (onMobilePresenceChange) {
    let previousConnected: boolean | undefined;
    const syncPresence = () => {
      const state = channel.presenceState() as Record<string, Array<{ role?: string }>>;
      const mobileConnected = Object.values(state)
        .flat()
        .some(presence => presence?.role === "mobile");
      if (previousConnected !== mobileConnected) {
        previousConnected = mobileConnected;
        onMobilePresenceChange(mobileConnected);
      }
    };
    channel = channel.on("presence", { event: "sync" }, syncPresence);
  }

  const publisher = presenceRole === "mobile"
    ? createPresencePublisher<"mobile">(role => channel.track({ role, connected_at: new Date().toISOString() }))
    : null;
  publisher?.update("mobile");
  let disposed = false;
  channel.subscribe(status => {
    if (disposed) return;
    publisher?.setReady(status === "SUBSCRIBED");
    if (status === "SUBSCRIBED") onReady?.();
  });

  return () => {
    disposed = true;
    publisher?.dispose();
    void supabase.removeChannel(channel);
  };
}
