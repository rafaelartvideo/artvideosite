/**
 * Sugestão de equipamento, marca, modelo e campos extras a partir de um item de nota fiscal.
 *
 * Regras de segurança (decisão do produto):
 *  - Nada é cadastrado aqui: a função só sugere. Registro novo exige confirmação do funcionário.
 *  - Nunca usa a descrição comercial inteira como modelo.
 *  - Nunca inventa marca, modelo ou número de série: sem evidência, o campo fica sem sugestão.
 *  - Número de série só é "confiável" quando está escrito de forma explícita (N/S, Nº de série...) e o item é unitário.
 *  - Marcas fora do cadastro só são sugeridas quando constam na lista de marcas conhecidas abaixo.
 */

export type CatalogType = { id: string; name: string };
export type CatalogBrand = { id: string; name: string; equipment_type_id: string };
export type CatalogModel = { id: string; name: string; equipment_brand_id: string };
export type CatalogTechnicalField = { id: string; label: string; field_key: string; is_active?: boolean };
export type InvoiceProductInput = {
  code?: string; ean?: string; description: string; additionalInfo?: string; quantity?: number;
};
export type Confidence = "exact" | "likely";
export type Suggestion = { id: string | null; name: string; confidence: Confidence };
export type EquipmentSuggestion = {
  type: Suggestion | null;
  brand: Suggestion | null;
  model: Suggestion | null;
  productCode: string;
  ean: string;
  serial: { value: string; confident: boolean } | null;
  technicalValues: Record<string, string>;
  /** Tipo de equipamento tem relevância para assistência técnica (televisor, celular, notebook...). */
  relevant: boolean;
};

export function normalizeText(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

function hasWord(haystack: string, needle: string) {
  if (!needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

// Categorias de interesse da assistência técnica: apelidos reconhecidos e nome sugerido quando o cadastro não tem.
const CATEGORIES: ReadonlyArray<{ label: string; aliases: string[] }> = [
  { label: "Televisor", aliases: ["SMART TV", "TELEVISOR", "TELEVISAO", "TV"] },
  { label: "Celular", aliases: ["SMARTPHONE", "CELULAR", "TELEFONE CELULAR"] },
  { label: "Notebook", aliases: ["NOTEBOOK", "LAPTOP", "ULTRABOOK"] },
  { label: "Tablet", aliases: ["TABLET"] },
  { label: "Monitor", aliases: ["MONITOR"] },
  { label: "Computador", aliases: ["DESKTOP", "COMPUTADOR", "ALL IN ONE"] },
  { label: "Impressora", aliases: ["IMPRESSORA", "MULTIFUNCIONAL"] },
  { label: "Caixa de som", aliases: ["CAIXA DE SOM", "SOUNDBAR", "BARRA DE SOM"] },
  { label: "Fone de ouvido", aliases: ["FONE DE OUVIDO", "HEADSET", "HEADPHONE", "FONE BLUETOOTH"] },
  { label: "Videogame", aliases: ["VIDEOGAME", "VIDEO GAME", "CONSOLE"] },
  { label: "Roteador", aliases: ["ROTEADOR"] },
  { label: "Projetor", aliases: ["PROJETOR"] },
  { label: "Câmera", aliases: ["CAMERA", "WEBCAM"] },
  { label: "Micro-ondas", aliases: ["MICROONDAS", "MICRO ONDAS"] },
  { label: "Geladeira", aliases: ["GELADEIRA", "REFRIGERADOR", "FREEZER"] },
  { label: "Lavadora", aliases: ["LAVADORA", "MAQUINA DE LAVAR", "LAVA E SECA"] },
  { label: "Ar-condicionado", aliases: ["AR CONDICIONADO", "SPLIT"] },
  { label: "Aspirador", aliases: ["ASPIRADOR"] },
  { label: "Relógio inteligente", aliases: ["SMARTWATCH", "RELOGIO INTELIGENTE"] },
];

// Marcas conhecidas de eletroeletrônicos: só servem de sugestão quando a marca ainda não existe no cadastro.
const KNOWN_BRANDS = [
  "Samsung", "LG", "Sony", "Philips", "Panasonic", "Apple", "Motorola", "Xiaomi", "Lenovo", "Dell", "HP", "Acer", "Asus",
  "JBL", "Multilaser", "Positivo", "Philco", "TCL", "AOC", "Semp", "Britânia", "Electrolux", "Consul", "Brastemp", "Midea",
  "Gree", "Elgin", "Intelbras", "Epson", "Canon", "Brother", "Hikvision", "Huawei", "Realme", "Nokia", "Toshiba", "Sharp",
  "Hisense", "Mondial", "Arno", "Oster", "Cadence", "Wap", "Karcher", "Garmin", "GoPro", "Logitech", "Microsoft", "Nintendo",
  "Kindle", "Amazon", "Google", "Edifier", "Harman", "Bose", "Pioneer", "Aiwa", "Tp-Link", "D-Link", "Mercusys", "Ubiquiti",
];

const NOISE_TOKENS = new Set([
  "SMART", "TV", "LED", "LCD", "OLED", "QLED", "UHD", "FULL", "HD", "4K", "8K", "HDR", "WIFI", "BLUETOOTH", "BIVOLT", "PRETO",
  "BRANCO", "CINZA", "PRATA", "AZUL", "VERDE", "VERMELHO", "ROSA", "DOURADO", "GRAFITE", "POL", "POLEGADAS", "NOVO", "COM", "SEM",
  "FIO", "PARA", "DE", "DA", "DO", "E", "UN", "PC", "CX", "KIT", "ANDROID", "GOOGLE", "TIZEN", "ROKU", "WEBOS", "DUAL", "SIM",
]);
const UNIT_TOKEN = /^\d+(?:[.,]\d+)?(?:GB|TB|MB|POL|W|V|HZ|MM|CM|KG|L|ML|MAH|BTU|BTUS|MHZ|GHZ|MP|X)$/;

function bestMatchByName<T extends { name: string }>(items: T[], description: string) {
  let best: { item: T; size: number } | null = null;
  const compactDescription = description.replace(/ /g, "");
  for (const item of items) {
    const normalized = normalizeText(item.name);
    if (normalized.length < 2) continue;
    const exactWord = hasWord(description, normalized);
    // Modelos escritos com ou sem separador (UN55AU7700 / UN 55 AU 7700) são equivalentes.
    const compactMatch = normalized.length >= 4 && /\d/.test(normalized) && compactDescription.includes(normalized.replace(/ /g, ""));
    if ((exactWord || compactMatch) && (!best || normalized.length > best.size)) best = { item, size: normalized.length };
  }
  return best?.item ?? null;
}

function explicitSerials(text: string) {
  const found = new Set<string>();
  const pattern = /(?:N[º°O.]?\s*(?:DE\s*)?S[ÉE]RIE|S\/N|N\/S|SERIAL(?:\s*NUMBER)?|NUM(?:ERO)?\.?\s*(?:DE\s*)?S[ÉE]RIE)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/]{5,31})/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.add(match[1].toUpperCase());
  return [...found];
}

/** Tokens da descrição preservando hífen e barra (modelos como A515-57 ou SM-A546). */
function rawTokens(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()
    .split(/[^A-Z0-9\-\/]+/).map(token => token.replace(/^[-\/]+|[-\/]+$/g, "")).filter(Boolean);
}

function modelCandidate(description: string, brandName: string, typeWords: string[]) {
  const brand = normalizeText(brandName);
  const tokens = rawTokens(description);
  const skip = new Set([...typeWords.flatMap(word => word.split(" ")), ...brand.split(" ")]);
  const candidates = tokens.filter(token => {
    if (token.length < 4 || token.length > 24) return false;
    if (skip.has(token) || NOISE_TOKENS.has(token) || UNIT_TOKEN.test(token)) return false;
    if (/^\d+[-\/]\d+$/.test(token)) return false;
    return /[A-Z]/.test(token) && /\d/.test(token);
  });
  if (!candidates.length) return "";
  const brandIndex = brand ? tokens.indexOf(brand.split(" ")[0]) : -1;
  const afterBrand = brandIndex >= 0 ? candidates.find(token => tokens.indexOf(token) > brandIndex) : undefined;
  return afterBrand || candidates[0];
}

export function suggestEquipmentFromProduct(
  product: InvoiceProductInput,
  catalog: { types: CatalogType[]; brands: CatalogBrand[]; models: CatalogModel[] },
  technicalFields: CatalogTechnicalField[] = [],
): EquipmentSuggestion {
  const description = normalizeText(`${product.description} ${product.additionalInfo ?? ""}`);
  const productOnly = normalizeText(product.description);

  // 1) Tipo de equipamento: pelo cadastro (nome ou apelido da mesma categoria) e, na falta, categoria conhecida.
  const category = CATEGORIES
    .map(item => ({ item, size: Math.max(0, ...item.aliases.filter(alias => hasWord(productOnly, alias)).map(alias => alias.length)) }))
    .filter(entry => entry.size > 0).sort((a, b) => b.size - a.size)[0]?.item ?? null;
  const categoryWords = category ? category.aliases.map(normalizeText) : [];
  let typeMatch: CatalogType | null = null;
  const byName = bestMatchByName(catalog.types, productOnly);
  if (byName) typeMatch = byName;
  else if (category) {
    typeMatch = catalog.types.find(item => {
      const name = normalizeText(item.name);
      return categoryWords.some(word => word === name || hasWord(name, word) || hasWord(word, name)) || name === normalizeText(category.label);
    }) ?? null;
  }
  let type: Suggestion | null = typeMatch
    ? { id: typeMatch.id, name: typeMatch.name, confidence: "exact" }
    : category ? { id: null, name: category.label, confidence: "likely" } : null;

  // 2) Marca: cadastro (do tipo, quando conhecido) e, depois, lista de marcas conhecidas.
  const brandPool = typeMatch ? catalog.brands.filter(brand => brand.equipment_type_id === typeMatch!.id) : catalog.brands;
  let brandMatch = bestMatchByName(brandPool, description);
  if (!typeMatch && brandMatch) {
    const sameBrandTypes = new Set(catalog.brands.filter(brand => normalizeText(brand.name) === normalizeText(brandMatch!.name)).map(brand => brand.equipment_type_id));
    if (sameBrandTypes.size === 1) {
      const inferred = catalog.types.find(item => item.id === brandMatch!.equipment_type_id) ?? null;
      if (inferred) { typeMatch = inferred; type = { id: inferred.id, name: inferred.name, confidence: "likely" }; }
    } else {
      brandMatch = null;
    }
  }
  let brand: Suggestion | null = brandMatch ? { id: brandMatch.id, name: brandMatch.name, confidence: "exact" } : null;
  if (!brand) {
    const known = KNOWN_BRANDS.find(name => hasWord(description, normalizeText(name)));
    if (known) brand = { id: null, name: known, confidence: "likely" };
  }

  // 3) Modelo: cadastro da marca; sem ele, um código de modelo plausível (nunca a descrição inteira).
  let model: Suggestion | null = null;
  const modelPool = brandMatch ? catalog.models.filter(item => item.equipment_brand_id === brandMatch!.id) : [];
  const modelMatch = bestMatchByName(modelPool, description);
  if (modelMatch) model = { id: modelMatch.id, name: modelMatch.name, confidence: "exact" };
  else {
    const candidate = modelCandidate(product.description, brand?.name ?? "", categoryWords);
    if (candidate) model = { id: null, name: candidate, confidence: "likely" };
  }

  // 4) Número de série: somente quando escrito explicitamente e o item é unitário.
  const serials = explicitSerials(`${product.additionalInfo ?? ""} ${product.description}`);
  const quantityOk = (product.quantity ?? 1) <= 1;
  const serial = serials.length === 1 ? { value: serials[0], confident: quantityOk } : null;

  // 5) Campos adicionais configurados para o tipo: código do produto, EAN e voltagem.
  const technicalValues: Record<string, string> = {};
  const voltage = /\bBIVOLT\b/.test(description) ? "Bivolt" : (/\b(110|127|220)\s?V\b/.exec(description)?.[1] ? `${/\b(110|127|220)\s?V\b/.exec(description)![1]}V` : "");
  for (const field of technicalFields) {
    if (field.is_active === false) continue;
    const label = normalizeText(`${field.label} ${field.field_key}`);
    if (/\b(EAN|GTIN|BARRAS)\b/.test(label)) { if (product.ean) technicalValues[field.id] = product.ean; }
    else if (/\b(CODIGO|SKU|REFERENCIA|PRODUTO)\b/.test(label) && !/SERIE/.test(label)) { if (product.code) technicalValues[field.id] = product.code; }
    else if (/\bVOLT/.test(label)) { if (voltage) technicalValues[field.id] = voltage; }
  }

  return {
    type, brand, model,
    productCode: String(product.code ?? ""),
    ean: String(product.ean ?? ""),
    serial,
    technicalValues,
    relevant: Boolean(category || typeMatch),
  };
}

/** Pontuação para pré-selecionar o produto mais relevante para a assistência técnica (maior valor primeiro). */
export function repairRelevanceScore(
  product: InvoiceProductInput & { totalValue?: number },
  catalog: { types: CatalogType[] },
) {
  const text = normalizeText(product.description);
  let score = 0;
  if (CATEGORIES.some(category => category.aliases.some(alias => hasWord(text, alias)))) score += 100;
  if (catalog.types.some(type => hasWord(text, normalizeText(type.name)))) score += 100;
  if (KNOWN_BRANDS.some(brand => hasWord(text, normalizeText(brand)))) score += 20;
  if (modelCandidate(product.description, "", [])) score += 10;
  score += Math.min(10, Math.floor((product.totalValue ?? 0) / 200));
  return score;
}

/**
 * Seleção inicial: o único produto relevante (e só ele) vem marcado; havendo vários relevantes ou nenhum,
 * o funcionário escolhe. Os demais itens continuam disponíveis.
 */
export function preselectProductIndex(
  products: Array<InvoiceProductInput & { index: number; totalValue?: number }>,
  catalog: { types: CatalogType[] },
) {
  if (products.length === 1) return products[0].index;
  const scored = products.map(product => ({ index: product.index, score: repairRelevanceScore(product, catalog) }));
  const relevant = scored.filter(entry => entry.score >= 100);
  return relevant.length === 1 ? relevant[0].index : null;
}
