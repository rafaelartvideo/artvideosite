import { supabase } from "@/lib/supabase";
import { buildServiceTrackingUrl, parseServiceTrackingToken } from "../domain/service-tracking-link.mjs";

/** Link privado e QR code de acompanhamento para documentos da OS (somente Artvideo). */
export type PublicTrackingPrint = { url: string; qrSvg: string | null };

export const PUBLIC_TRACKING_PRINT_FIELDS = ["order.tracking_url", "order.tracking_qr"] as const;

let artvideoOrganization: Promise<string> | null = null;

function artvideoOrganizationId(): Promise<string> {
  artvideoOrganization ??= Promise.resolve(supabase.rpc("artvideo_organization_id")).then(({ data, error }) => {
    if (error) { artvideoOrganization = null; throw error; }
    return String(data || "");
  });
  return artvideoOrganization;
}

/** Monta o link (e o QR, se o modelo pedir) para OS da Artvideo; nas demais empresas devolve null. */
export async function loadPublicTrackingPrint(
  order: { organization_id?: string | null; tracking_token?: string | null } | null | undefined,
  selectedFields: Iterable<string>,
  isArtvideoOrganization: (organizationId: string) => Promise<boolean> = async (id) => id === await artvideoOrganizationId(),
): Promise<PublicTrackingPrint | null> {
  const fields = new Set(selectedFields);
  if (!PUBLIC_TRACKING_PRINT_FIELDS.some((key) => fields.has(key))) return null;
  const token = parseServiceTrackingToken(order?.tracking_token || "");
  if (!token || !order?.organization_id) return null;
  try {
    if (!(await isArtvideoOrganization(order.organization_id))) return null;
    const url = buildServiceTrackingUrl(token);
    if (!fields.has("order.tracking_qr")) return { url, qrSvg: null };
    // Gerado no navegador: o token nunca é enviado a um serviço externo de QR code.
    const [{ createElement }, { renderToStaticMarkup }, { QRCodeSVG }] = await Promise.all([
      import("react"), import("react-dom/server"), import("qrcode.react"),
    ]);
    return { url, qrSvg: renderToStaticMarkup(createElement(QRCodeSVG, { value: url, size: 112, level: "M", marginSize: 2 })) };
  } catch (error) {
    // O documento continua sendo impresso; só o link/QR fica de fora.
    console.warn("[DOCUMENTS] link de acompanhamento indisponível:", error);
    return null;
  }
}
