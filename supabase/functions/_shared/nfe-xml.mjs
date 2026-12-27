// Leitura do XML de NF-e/NFC-e (nfeProc ou NFe) sem dependências: serve à Edge Function e ao CRM.
// Extrai somente o que a assistência técnica precisa. Nada é inventado: campo ausente vira "" ou null.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXmlText(value) {
  return String(value ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code) => {
      const lower = code.toLowerCase();
      if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
      if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
      return ENTITIES[lower] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function block(xml, name) {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? match[1] : "";
}

function blocks(xml, name) {
  const found = [];
  const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g");
  let match;
  while ((match = pattern.exec(xml))) found.push({ inner: match[1], open: match[0].slice(0, match[0].indexOf(">") + 1) });
  return found;
}

function field(xml, name) {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? decodeXmlText(match[1]) : "";
}

function number(value) {
  const parsed = Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Prazo de garantia citado no próprio documento (ex.: "Garantia: 12 meses"). Devolve meses ou null. */
export function warrantyMonthsFromText(text) {
  const source = String(text ?? "");
  const match = /garantia[^0-9]{0,40}(\d{1,3})\s*(meses|m[eê]s|anos?|dias?)/i.exec(source)
    || /(\d{1,3})\s*(meses|m[eê]s|anos?|dias?)\s*(?:de\s*)?garantia/i.exec(source);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!amount) return null;
  if (unit.startsWith("ano")) return Math.min(amount * 12, 120);
  if (unit.startsWith("dia")) return Math.max(1, Math.round(amount / 30));
  return Math.min(amount, 120);
}

/**
 * Lê um XML de NF-e/NFC-e. Retorna null quando o texto não é uma nota.
 * `cancelled` só é verdadeiro quando o próprio arquivo traz evento de cancelamento (110111):
 * a ausência dele NÃO prova que a nota continua válida.
 */
export function parseNfeXml(xmlText) {
  const xml = String(xmlText ?? "");
  const inf = /<infNFe\b[^>]*>([\s\S]*?)<\/infNFe>/.exec(xml);
  if (!inf) return null;
  const infOpen = /<infNFe\b[^>]*>/.exec(xml)[0];
  const body = inf[1];
  const key = (/Id="NFe([0-9A-Za-z]{44})"/.exec(infOpen) || [])[1] || field(xml, "chNFe");
  const ide = block(body, "ide");
  const emit = block(body, "emit");
  const emitAddress = block(emit, "enderEmit");
  const dest = block(body, "dest");
  const destAddress = block(dest, "enderDest");
  const total = block(block(body, "total"), "ICMSTot");
  const prot = block(xml, "infProt");
  const issuedAt = field(ide, "dhEmi") || field(ide, "dEmi");
  const complement = field(block(body, "infAdic"), "infCpl");

  const products = blocks(body, "det").map((det, position) => {
    const prod = block(det.inner, "prod");
    const ean = field(prod, "cEAN");
    const tributaryEan = field(prod, "cEANTrib");
    const eanValue = [ean, tributaryEan].find(value => /^\d{8,14}$/.test(value)) || "";
    const nItem = Number((/nItem="(\d+)"/.exec(det.open) || [])[1]) || position + 1;
    return {
      index: position,
      item: nItem,
      code: field(prod, "cProd"),
      ean: eanValue,
      description: field(prod, "xProd"),
      ncm: field(prod, "NCM"),
      cfop: field(prod, "CFOP"),
      unit: field(prod, "uCom"),
      quantity: number(field(prod, "qCom")),
      unitValue: number(field(prod, "vUnCom")),
      totalValue: number(field(prod, "vProd")),
      additionalInfo: field(det.inner, "infAdProd"),
    };
  });

  const buyerDocument = field(dest, "CNPJ") || field(dest, "CPF") || field(dest, "idEstrangeiro");
  const cancelled = /<tpEvento>110111<\/tpEvento>/.test(xml);
  const statusCode = field(prot, "cStat");
  const warrantyText = [complement, ...products.map(item => `${item.description} ${item.additionalInfo}`)].join(" \n ");

  return {
    key: String(key).toUpperCase(),
    model: field(ide, "mod"),
    series: field(ide, "serie"),
    number: field(ide, "nNF"),
    issuedAt,
    issueDate: issuedAt.slice(0, 10),
    operation: field(ide, "natOp"),
    emitter: {
      document: field(emit, "CNPJ") || field(emit, "CPF"),
      name: field(emit, "xNome"),
      tradeName: field(emit, "xFant"),
      city: field(emitAddress, "xMun"),
      uf: field(emitAddress, "UF"),
    },
    buyer: {
      document: buyerDocument,
      documentKind: field(dest, "CNPJ") ? "cnpj" : field(dest, "CPF") ? "cpf" : buyerDocument ? "other" : "",
      name: field(dest, "xNome"),
      city: field(destAddress, "xMun"),
      uf: field(destAddress, "UF"),
    },
    totalValue: number(field(total, "vNF")),
    products,
    additionalInfo: complement,
    protocol: {
      statusCode,
      reason: field(prot, "xMotivo"),
      receivedAt: field(prot, "dhRecbto"),
      number: field(prot, "nProt"),
      authorized: statusCode === "100" || statusCode === "150",
    },
    cancelled,
    warrantyMonthsStated: warrantyMonthsFromText(warrantyText),
  };
}

/** Soma meses a uma data AAAA-MM-DD mantendo o dia (ou o último dia do mês). */
export function addMonthsToIsoDate(isoDate, months) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate ?? ""));
  if (!match || !Number.isFinite(months)) return "";
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1 + Math.trunc(months);
  const day = Number(match[3]);
  const target = new Date(Date.UTC(year, monthIndex, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

/** CPF/CNPJ parcialmente oculto para quem não pode ver o documento completo. */
export function maskDocument(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  if (digits.length === 14) return `**.${digits.slice(2, 5)}.${digits.slice(5, 8)}/****-**`;
  return digits ? "***" : "";
}
