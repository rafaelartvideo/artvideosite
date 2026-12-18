// Monta o baseline em ordem de dependência a partir da saída de extract.mjs.
// uso: node scripts/supabase-baseline/assemble.mjs <pasta da extração> <saida.sql>
import fs from "node:fs";

const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error("uso: node scripts/supabase-baseline/assemble.mjs <pasta da extração> <saida.sql>");
  process.exit(2);
}
const d = (p) => JSON.parse(fs.readFileSync(`${dir}/${p}.out.json`, "utf8"));
const A = d("a"), B = d("b"), C = d("c"), D = d("d"), P = d("p"), V = d("v") || [];
const F = [];
for (let i = 0; fs.existsSync(`${dir}/fn${i}.out.json`); i++) F.push(...(d("fn" + i) || []));
const views = []; const byK = new Map(V.map((v) => [v.k, v])); const seen = new Set();
const visit = (v) => { if (seen.has(v.k)) return; seen.add(v.k); for (const dep of v.deps || []) if (byK.has(dep)) visit(byK.get(dep)); views.push(v.ddl); };
V.forEach(visit);
const fnDdl = (x) => x.ddl.replace(/\s*$/, "") + ";";
const sec = (title, list) => `\n-- ${"=".repeat(70)}\n-- ${title} (${(list || []).length})\n-- ${"=".repeat(70)}\n` + (list || []).join("\n") + "\n";
const body = [
  sec("Schemas", A.schemas), sec("Extensões", A.extensions), sec("Sequências", A.sequences),
  sec("Funções sem tipo de tabela na assinatura", F.filter((x) => !x.rel).map(fnDdl)),
  sec("Tabelas", A.tables), sec("Opções de tabela", A.tableopts),
  sec("Funções com tipo de tabela na assinatura", F.filter((x) => x.rel).map(fnDdl)),
  sec("Views (ordem de dependência)", views), sec("Defaults", B.defaults), sec("Sequências vinculadas", B.owned),
  sec("Constraints (PK, unique, exclusão, check)", B.constraints), sec("Índices (antes das FKs: algumas FKs usam índices únicos)", C.indexes),
  sec("Chaves estrangeiras", B.fks), sec("Gatilhos", C.triggers), sec("RLS", A.rls),
  sec("Políticas (inclui storage e realtime)", C.policies),
  sec("Permissões de schema", D.schema), sec("Permissões de tabelas, views e sequências", D.rel),
  sec("Permissões de coluna", D.col), sec("Permissões de funções", D.fn), sec("Privilégios padrão", D.defacl),
  sec("Comentários", C.comments), sec("Publicação Realtime", C.publication),
  sec("Plataforma: gatilhos em auth/storage", P.auth_triggers), sec("Plataforma: buckets do Storage", P.buckets),
  sec("Plataforma: jobs do pg_cron", P.cron),
].join("");
const head = `-- Baseline do schema real de produção (Union World / Eletrônica ArtVideo).
-- Gerado a partir do catálogo de produção (somente leitura), em ${new Date().toISOString().slice(0, 10)}.
-- NÃO contém dados de clientes. Sequências começam do valor inicial (os valores atuais são dados).
-- Fora do baseline (gerenciados pelo Supabase): schemas auth, storage, realtime, vault, cron, net,
-- graphql, extensions e seus objetos, papéis da plataforma e event triggers.
-- Em produção este arquivo NÃO é executado: é registrado no histórico (ver docs/audits/2026-12-18-migration-baseline.md).
set check_function_bodies = false;
set client_min_messages = warning;
select pg_catalog.set_config('search_path', '', false);
`;
fs.writeFileSync(out, head + body);
console.log("bytes", (head + body).length, "funções", F.length, "views", views.length);
