// Only the authenticated desktop owner may extend a connected mobile session.
// Keep the 20-minute idle window and cap the entire lease at two hours.
const MINUTE = 60_000;
export function nextMobileExpiry(session, now = Date.now()) {
  if (session.status !== "active" || !session.connected_at || !session.last_seen_at) return null;
  const expiry = Date.parse(session.expires_at);
  const created = Date.parse(session.created_at);
  const seen = Date.parse(session.last_seen_at);
  if (![expiry, created, seen].every(Number.isFinite) || expiry <= now || expiry - now > 5 * MINUTE || seen > now) return null;
  const next = Math.min(seen + 20 * MINUTE, now + 20 * MINUTE, created + 120 * MINUTE);
  return next > expiry ? new Date(next).toISOString() : null;
}

export async function renewOwnedMobileLease(admin, session, now = Date.now()) {
  const expiresAt = nextMobileExpiry(session, now);
  if (!expiresAt) return;
  const { data, error } = await admin.from("device_capture_sessions")
    .update({ expires_at: expiresAt, updated_at: new Date(now).toISOString() })
    .eq("id", session.id).eq("created_by", session.created_by).eq("status", "active")
    .eq("expires_at", session.expires_at).gt("expires_at", new Date(now).toISOString())
    .select("expires_at").maybeSingle();
  if (error) throw error;
  if (data) session.expires_at = data.expires_at;
}
