import type { WhatsAppChannel } from "../infrastructure/whatsapp-channels.repository";

// Apenas um canal de atendimento pode estar em uso. Sessões de reserva e
// conexões operacionais ainda não liberadas não geram alarmes.
export function disconnectedServiceChannel(channels: WhatsAppChannel[]): WhatsAppChannel | null {
  const service = channels.filter(channel => channel.purpose !== "operational");
  if (service.some(channel => channel.state === "connected" || channel.state === "connecting")) return null;
  return service.filter(channel => Boolean(channel.phone && channel.last_connected_at) &&
    (channel.state === "disconnected" || channel.state === "error"))
    .sort((a, b) => Date.parse(b.last_connected_at || "") - Date.parse(a.last_connected_at || ""))[0] || null;
}

export function serviceChannelToCheck(channels: WhatsAppChannel[], now: number): WhatsAppChannel | null {
  return channels.find(channel => channel.purpose !== "operational" && channel.state === "connected" &&
    (!channel.last_checked_at || now - Date.parse(channel.last_checked_at) >= 120_000)) || null;
}
