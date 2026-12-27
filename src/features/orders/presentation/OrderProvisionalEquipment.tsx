import { OrderImageThumb, type OrderImage } from "./OrderImages";

// Apenas uma imagem de apresentação: sem mediaId, arquivo ou vínculo ao banco.
const provisionalSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 333" width="800" height="666"><rect width="400" height="333" fill="#f4f4f5"/><text x="200" y="55" text-anchor="middle" fill="#27272a" font-family="Arial,sans-serif" font-size="25" font-weight="700">FOTO PROVISÓRIA</text><g transform="translate(158 101)" fill="none" stroke="#71717a" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="74" height="74" rx="7"/><circle cx="27" cy="27" r="8"/><path d="M8 68l23-24 14 14 16-18 18 21M0 0l84 84"/></g><g text-anchor="middle" fill="#b91c1c" font-family="Arial,sans-serif" font-size="23" font-weight="700"><text x="200" y="254">Trocar pela foto real</text><text x="200" y="284">do equipamento</text></g></svg>`;
const provisionalUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(provisionalSvg);

export function ProvisionalEquipmentPhoto({ kind, onView }: { kind: "label" | "equipment"; onView?: (image: OrderImage) => void }) {
  const image: OrderImage = { key: "provisional-" + kind, kind, name: kind === "label" ? "Foto provisória da etiqueta" : "Foto provisória do equipamento", url: provisionalUrl };
  return <OrderImageThumb image={image} onView={() => onView?.(image)} />;
}
