// Normalização central de telefones brasileiros (WhatsApp, PABX e cadastros).
// Regra do nono dígito: só celular brasileiro. Fixo (começa em 2 a 5) e número estrangeiro nunca ganham dígito.

const onlyDigits = (value) => String(value ?? "").replace(/\D/g, "");

/**
 * Interpreta um número como brasileiro.
 * @returns {{ kind: "mobile"|"landline"|"foreign"|"unknown", ddd?: string, local?: string,
 *   canonical?: string, withoutNinth?: string, digits: string }}
 *   `canonical` é o celular com 55 + DDD + 9 dígitos; `withoutNinth` é a variante antiga que o WhatsApp
 *   ainda usa em alguns cadastros. Ambos servem para casar o mesmo contato sem duplicá-lo.
 */
export function parseBrazilianPhone(value) {
  let digits = onlyDigits(value);
  if (!digits) return { kind: "unknown", digits };
  const hasCountry = digits.startsWith("55") && (digits.length === 12 || digits.length === 13);
  if (hasCountry) digits = digits.slice(2);
  else if (digits.length !== 10 && digits.length !== 11) {
    return { kind: digits.length >= 8 && !digits.startsWith("55") ? "foreign" : "unknown", digits: onlyDigits(value) };
  }
  const ddd = digits.slice(0, 2);
  const local = digits.slice(2);
  if (!/^[1-9][1-9]$/.test(ddd)) return { kind: "unknown", digits: onlyDigits(value) };
  if (local.length === 9 && local[0] === "9") {
    // A variante antiga só existe quando os 8 dígitos restantes começam em 6 a 9; senão colidiria com um fixo.
    const legacy = /^[6-9]/.test(local.slice(1)) ? "55" + ddd + local.slice(1) : undefined;
    return { kind: "mobile", ddd, local, canonical: "55" + ddd + local, withoutNinth: legacy, digits: onlyDigits(value) };
  }
  if (local.length === 8 && /^[6-9]/.test(local)) {
    return { kind: "mobile", ddd, local: "9" + local, canonical: "55" + ddd + "9" + local, withoutNinth: "55" + ddd + local, digits: onlyDigits(value) };
  }
  if (local.length === 8 && /^[2-5]/.test(local)) {
    return { kind: "landline", ddd, local, canonical: "55" + ddd + local, digits: onlyDigits(value) };
  }
  return { kind: "unknown", digits: onlyDigits(value) };
}

/** Chaves equivalentes de um número para comparar WhatsApp, PABX e cadastro de clientes. */
export function phoneMatchKeys(value) {
  const parsed = parseBrazilianPhone(value);
  if (parsed.kind === "mobile") return parsed.withoutNinth ? [parsed.canonical, parsed.withoutNinth] : [parsed.canonical];
  if (parsed.kind === "landline") return [parsed.canonical];
  return parsed.digits ? [parsed.digits] : [];
}

export function samePhone(a, b) {
  const keys = new Set(phoneMatchKeys(a));
  return phoneMatchKeys(b).some((key) => keys.has(key));
}

/** Número a gravar no PABX: celular brasileiro comprovado recebe o nono dígito; o resto fica como veio. */
export function pbxPhoneFor(value) {
  const parsed = parseBrazilianPhone(value);
  return parsed.kind === "mobile" || parsed.kind === "landline" ? parsed.canonical : onlyDigits(value);
}
