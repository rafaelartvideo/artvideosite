// Chave de acesso de NF-e (modelo 55) e NFC-e (modelo 65): validação, identificação e leitura de QR Code.
// Módulo puro, sem dependências: usado pela Edge Function e pelo CRM (mesmas regras nos dois lados).
//
// Layout (44 posições): cUF(2) AAMM(4) CNPJ(14) mod(2) série(3) nNF(9) tpEmis(1) cNF(8) cDV(1).
// A partir do CNPJ alfanumérico, as posições 7 a 18 (1-based) podem conter letras A-Z.

export const UF_BY_IBGE_CODE = Object.freeze({
  11: "RO", 12: "AC", 13: "AM", 14: "RR", 15: "PA", 16: "AP", 17: "TO",
  21: "MA", 22: "PI", 23: "CE", 24: "RN", 25: "PB", 26: "PE", 27: "AL", 28: "SE", 29: "BA",
  31: "MG", 32: "ES", 33: "RJ", 35: "SP",
  41: "PR", 42: "SC", 43: "RS",
  50: "MS", 51: "MT", 52: "GO", 53: "DF",
});

export const ACCESS_KEY_PATTERN = /^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/;

/** Mantém somente letras e números, em maiúsculas. */
export function compactAccessKey(value) {
  return String(value ?? "").normalize("NFKD").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/** Dígito verificador módulo 11 (pesos 2..9 da direita para a esquerda); letras valem código ASCII - 48. */
export function accessKeyCheckDigit(first43) {
  const body = String(first43);
  let weight = 2;
  let sum = 0;
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += (body.charCodeAt(index) - 48) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

/**
 * Analisa uma chave já normalizada. Nunca lança erro: devolve { valid:false, reason } quando inválida.
 * reason: "length" | "format" | "uf" | "model" | "check_digit"
 */
export function parseAccessKey(raw) {
  const key = compactAccessKey(raw);
  if (key.length !== 44) return { valid: false, reason: "length", key };
  if (!ACCESS_KEY_PATTERN.test(key)) return { valid: false, reason: "format", key };
  const ufCode = Number(key.slice(0, 2));
  const uf = UF_BY_IBGE_CODE[ufCode];
  if (!uf) return { valid: false, reason: "uf", key };
  const model = key.slice(20, 22);
  if (model !== "55" && model !== "65") return { valid: false, reason: "model", key, model };
  if (accessKeyCheckDigit(key.slice(0, 43)) !== Number(key[43])) return { valid: false, reason: "check_digit", key };
  const year = 2000 + Number(key.slice(2, 4));
  const month = Number(key.slice(4, 6));
  return {
    valid: true,
    key,
    model,
    documentKind: model === "55" ? "nfe" : "nfce",
    uf,
    ufCode,
    emitterCnpj: key.slice(6, 20),
    series: String(Number(key.slice(22, 25))),
    number: String(Number(key.slice(25, 34))),
    issueYear: year,
    issueMonth: month >= 1 && month <= 12 ? month : null,
    emissionType: key[34],
  };
}

export function formatAccessKey(key) {
  return compactAccessKey(key).replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Endereço de QR Code só é aceito quando é http(s) de um domínio de governo (*.gov.br).
 * Domínios de terceiros nunca são tratados como portal oficial.
 */
export function isOfficialFiscalUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return host.endsWith(".gov.br") && !host.includes("xn--");
  } catch {
    return false;
  }
}

const KEY_QUERY_PARAMS = ["p", "chNFe", "chnfe", "chave", "nfe", "nNF", "key"];

function keyFromText(text) {
  const compact = compactAccessKey(text);
  if (compact.length === 44) return compact;
  const direct = String(text ?? "").toUpperCase().match(/(?<![0-9A-Z])[0-9]{6}[0-9A-Z]{12}[0-9]{26}(?![0-9A-Z])/);
  if (direct) return direct[0];
  const spaced = String(text ?? "").match(/(?:\d[\s.\-]?){44}/);
  if (spaced) return compactAccessKey(spaced[0]);
  return "";
}

/**
 * Interpreta o texto lido por leitor USB, câmera, colagem ou digitação.
 * Aceita: 44 caracteres (com ou sem separadores) ou URL de QR Code fiscal (parâmetro p=CHAVE|2|1|1|HASH, chNFe=...).
 * Retorna { ok, key, source:"key"|"url", officialUrl, ... dados de parseAccessKey } ou { ok:false, reason }.
 * reason: "empty" | "not_found" | "length" | "format" | "uf" | "model" | "check_digit"
 */
export function parseFiscalScan(input) {
  const text = String(input ?? "").trim();
  if (!text) return { ok: false, reason: "empty" };
  const isUrl = /^https?:\/\//i.test(text);
  let candidate = "";
  let officialUrl = "";
  if (isUrl) {
    try {
      const url = new URL(text);
      for (const name of KEY_QUERY_PARAMS) {
        const value = url.searchParams.get(name);
        if (!value) continue;
        const found = keyFromText(value.split("|")[0]);
        if (found) { candidate = found; break; }
      }
      if (!candidate) candidate = keyFromText(`${url.pathname}${url.search}${url.hash}`);
      if (candidate && isOfficialFiscalUrl(text)) officialUrl = url.toString();
    } catch {
      candidate = "";
    }
  } else {
    candidate = keyFromText(text);
    if (!candidate) {
      const compact = compactAccessKey(text);
      if (compact.length >= 30 && compact.length <= 60) candidate = compact;
    }
  }
  if (!candidate) return { ok: false, reason: "not_found" };
  const parsed = parseAccessKey(candidate);
  if (!parsed.valid) return { ok: false, reason: parsed.reason, key: parsed.key };
  return { ok: true, source: isUrl ? "url" : "key", officialUrl, ...parsed };
}

/** Mensagem curta em português para cada motivo de rejeição. */
export function fiscalScanErrorMessage(reason) {
  switch (reason) {
    case "empty": return "Informe a chave de acesso ou leia o QR Code da nota.";
    case "not_found": return "Não encontrei uma chave de acesso nesta leitura.";
    case "length": return "A chave de acesso deve ter 44 caracteres.";
    case "format": return "A chave de acesso contém caracteres inválidos.";
    case "uf": return "O código do estado da chave de acesso é inválido.";
    case "model": return "A chave não pertence a uma NF-e (55) nem a uma NFC-e (65).";
    case "check_digit": return "O dígito verificador da chave não confere. Confira a digitação.";
    default: return "Não foi possível interpretar a chave de acesso.";
  }
}

/**
 * Procura chaves de acesso válidas (dígito verificador conferido) num texto lido por OCR.
 * A chave impressa vem em blocos de 4 dígitos, às vezes quebrada em linhas ou com ruído entre os números; por isso
 * junta todos os dígitos do texto e testa cada janela de 44, aceitando só o que passa na validação completa.
 */
export function findAccessKeysInText(text) {
  const digits = String(text ?? "").replace(/\D+/g, "");
  const found = [];
  for (let start = 0; start + 44 <= digits.length; start += 1) {
    const candidate = digits.slice(start, start + 44);
    if (found.includes(candidate)) continue;
    if (parseAccessKey(candidate).valid) found.push(candidate);
  }
  return found;
}
