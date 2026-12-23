import { isOfficialFiscalUrl, type ParsedAccessKey } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";

/**
 * Portais oficiais das 27 unidades federativas para consultar uma NFC-e (modelo 65).
 * Somente endereços de governo (*.gov.br), nunca sites de terceiros.
 *
 * `scope`:
 *   - "consulta": página de consulta da NFC-e confirmada em 24/12/2026 (resposta HTTP < 400 a partir da rede do projeto);
 *   - "portal": a página específica não foi confirmada; usa o portal oficial da Secretaria da Fazenda da UF;
 *   - "pending": nem o portal respondeu na verificação; hoje nenhuma UF está nesse estado. Em 24/12/2026 PA, RN, AM, ES e MA
 *     foram confirmados (listas oficiais do Portal Nacional da NFC-e e respostas HTTP); AC e GO ficam no portal oficial com a
 *     limitação descrita em `limitation`.
 * A consulta pela chave não é automatizada: a SEFAZ exige digitação humana (captcha). Por isso o CRM abre o portal
 * oficial e oferece "Copiar chave de acesso".
 */
export type NfcePortal = { uf: string; name: string; url: string; scope: "consulta" | "portal" | "pending"; verifiedOn: string; limitation?: string };

/** Limitações conhecidas por UF, mostradas junto ao portal para o usuário saber o que esperar. */
const LIMITATIONS: Readonly<Record<string, string>> = {
  AC: "O endereço de consulta direta do Acre usa certificado ICP-Brasil que alguns navegadores não reconhecem e não pôde ser confirmado; abrimos a página oficial da SEFAZ-AC. Procure \"NFC-e\" nela.",
  GO: "A consulta direta de Goiás só abre a partir do QR Code impresso na nota (exige parâmetros do QR); abrimos a página oficial da Economia-GO. Se a nota tiver QR Code, use o aplicativo \"Usar celular\".",
  PA: "O portal do Pará pode bloquear acesso automatizado e redireciona para o novo sistema de consulta; se a página não abrir, tente novamente em alguns minutos.",
  ES: "O Espírito Santo usa a consulta pública nacional (SVRS) para NFC-e; o endereço redireciona para ela.",
};

const VERIFIED = "2026-12-24";

export const NFCE_PORTALS: Readonly<Record<string, NfcePortal>> = Object.freeze(Object.fromEntries(([
  ["AC", "Acre", "https://sefaz.ac.gov.br/", "portal"],
  ["AL", "Alagoas", "https://nfce.sefaz.al.gov.br/consultaNFCe.htm", "consulta"],
  ["AP", "Amapá", "https://www.sefaz.ap.gov.br/sate/seg/SEGf_AcessarFuncao.jsp?cdFuncao=FIS_1261", "consulta"],
  ["AM", "Amazonas", "https://sistemas.sefaz.am.gov.br/nfceweb/formConsulta.do", "consulta"],
  ["BA", "Bahia", "http://nfe.sefaz.ba.gov.br/servicos/nfce/default.aspx", "consulta"],
  ["CE", "Ceará", "http://nfce.sefaz.ce.gov.br/pages/consultaNota.jsf", "consulta"],
  ["DF", "Distrito Federal", "https://ww1.receita.fazenda.df.gov.br/documentosfiscais/consultar", "consulta"],
  ["ES", "Espírito Santo", "http://app.sefaz.es.gov.br/ConsultaNFCe/", "consulta"],
  ["GO", "Goiás", "https://goias.gov.br/economia/", "portal"],
  ["MA", "Maranhão", "http://www.nfce.sefaz.ma.gov.br/portal/consultaNFe.do?method=preFilterCupom&", "consulta"],
  ["MT", "Mato Grosso", "https://www.sefaz.mt.gov.br/nfce/consultanfce", "consulta"],
  ["MS", "Mato Grosso do Sul", "https://www.dfe.ms.gov.br/nfce/consulta/", "consulta"],
  ["MG", "Minas Gerais", "https://portalsped.fazenda.mg.gov.br/portalnfce/", "consulta"],
  ["PA", "Pará", "https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/consultanfce.seam", "consulta"],
  ["PB", "Paraíba", "https://www4.sefaz.pb.gov.br/atf/seg/SEGf_AcessarFuncao.jsp?cdFuncao=FIS_1410&chNFe=", "consulta"],
  ["PR", "Paraná", "https://www.sped.fazenda.pr.gov.br/NFCe/webservices/sped/nfce/completa", "consulta"],
  ["PE", "Pernambuco", "https://nfce.sefaz.pe.gov.br:444/nfce/consulta", "consulta"],
  ["PI", "Piauí", "https://consulta-nfce-web.prod.apps.ocp4.sefaz.pi.gov.br/nfce/consulta", "consulta"],
  ["RJ", "Rio de Janeiro", "https://www.fazenda.rj.gov.br/nfce/consulta", "consulta"],
  ["RN", "Rio Grande do Norte", "https://nfce.sefaz.rn.gov.br/portalDFE/NFCe/ConsultaNFCe.aspx", "consulta"],
  ["RS", "Rio Grande do Sul", "https://www.sefaz.rs.gov.br/NFE/NFE-NFC.aspx", "consulta"],
  ["RO", "Rondônia", "https://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp", "consulta"],
  ["RR", "Roraima", "https://portalapp.sefaz.rr.gov.br/nfce/servlet/wp_consulta_nfce", "consulta"],
  ["SC", "Santa Catarina", "https://sat.sef.sc.gov.br/nfce/consulta", "consulta"],
  ["SP", "São Paulo", "https://www.nfce.fazenda.sp.gov.br/consulta", "consulta"],
  ["SE", "Sergipe", "https://www.nfce.se.gov.br/nfce/consulta", "consulta"],
  ["TO", "Tocantins", "https://www.sefaz.to.gov.br/nfce", "consulta"],
] as const).map(([uf, name, url, scope]) => [uf, { uf, name, url, scope, verifiedOn: VERIFIED, ...(LIMITATIONS[uf] ? { limitation: LIMITATIONS[uf] } : {}) } satisfies NfcePortal])));

/**
 * Endereço para consultar a NFC-e: usa a URL oficial lida no QR Code quando ela é de governo (*.gov.br);
 * sem ela, o portal oficial da UF do emitente.
 */
export function nfceConsultUrl(scan: { officialUrl?: string } & Pick<Extract<ParsedAccessKey, { valid: true }>, "uf">) {
  if (scan.officialUrl && isOfficialFiscalUrl(scan.officialUrl)) {
    return { url: scan.officialUrl, origin: "qrcode" as const, portal: NFCE_PORTALS[scan.uf] ?? null };
  }
  const portal = NFCE_PORTALS[scan.uf];
  return { url: portal?.url ?? "", origin: "portal" as const, portal: portal ?? null };
}
