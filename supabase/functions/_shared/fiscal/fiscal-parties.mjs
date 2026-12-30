// Participantes de um XML fiscal para a busca por cliente.
// Guarda nomes (razão social e nome fantasia) e CPF/CNPJ de quem não é a própria empresa.
const roles = new Map();
for (const name of ["emit", "prest", "Prestador", "PrestadorServico", "IdentificacaoPrestador"]) roles.set(name, "issuer");
for (const name of ["dest", "toma", "toma4", "Tomador", "TomadorServico", "IdentificacaoTomador"]) roles.set(name, "recipient");
for (const name of ["rem", "exped", "receb", "interm", "Intermediario", "IntermediarioServico"]) roles.set(name, "other");
// Transportadora, autorizados a baixar o XML e locais de coleta/entrega não são o cliente.
const excluded = new Set(["transporta", "autXML", "retirada", "entrega", "Signature"]);
const nameLeaves = new Set(["xNome", "xFant", "RazaoSocial", "NomeFantasia"]);
const idLeaves = new Set(["CNPJ", "CPF", "Cnpj", "Cpf"]);

export const isPartyLeaf = leaf => nameLeaves.has(leaf) || idLeaves.has(leaf);

/** @param {Array<[string, string]>} leaves pares [caminho com "/", texto] */
export function collectParties(leaves, company) {
  const blocks = new Map();
  for (const [path, raw] of leaves) {
    const segments = String(path).split("/");
    const leaf = segments[segments.length - 1];
    const value = String(raw ?? "").trim();
    if (!value || !isPartyLeaf(leaf) || segments.some(segment => excluded.has(segment))) continue;
    const at = segments.findIndex(segment => roles.has(segment));
    if (at < 0 || at === segments.length - 1) continue;
    const key = segments.slice(0, at + 1).join("/");
    const block = blocks.get(key) ?? { names: [], ids: [] };
    if (nameLeaves.has(leaf)) block.names.push(value.replace(/\s+/g, " ").slice(0, 240));
    else {
      const digits = value.replace(/\D/g, "");
      if (digits.length === 11 || digits.length === 14) block.ids.push(digits);
    }
    blocks.set(key, block);
  }
  const own = String(company ?? "").replace(/\D/g, "");
  const external = [...blocks.values()].filter(block => !own || !block.ids.includes(own));
  const names = [...new Set(external.flatMap(block => block.names))].slice(0, 12);
  const ids = [...new Set(external.flatMap(block => block.ids))].slice(0, 12);
  return { party_names: names.join("\n"), party_tax_ids: ids.join(" ") };
}

/** Termo de busca por cliente enviado pela tela; vazio significa sem filtro. */
export function clientSearchTerm(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) throw Error("INVALID_FILTER");
  return value.trim() || null;
}
