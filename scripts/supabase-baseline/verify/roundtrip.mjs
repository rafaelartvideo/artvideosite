// Ida e volta: executa o baseline inteiro num banco PGlite novo, reextrai o catálogo com as mesmas
// consultas e compara com a extração de produção. Diferenças esperadas: as 4 extensões substituídas
// por stub (pg_cron, pg_net, pg_stat_statements, supabase_vault) e a formatação de alguns CHECK.
// uso: PGLITE_MODULE=... node scripts/supabase-baseline/verify/roundtrip.mjs <extração de produção> [baseline.sql]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newDb, scaffold, UNSUPPORTED_EXT } from "./scaffold.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const extract = path.join(here, "..", "extract");
const [prodDir, baselineFile = "supabase/migrations/20261218150000_production_baseline.sql"] = process.argv.slice(2);
if (!prodDir) { console.error("uso: node verify/roundtrip.mjs <extração de produção> [baseline.sql]"); process.exit(2); }
let sql = fs.readFileSync(baselineFile, "utf8"); const removed = [];
sql = sql.split("\n").map((l) => { if (/^create extension/.test(l) && UNSUPPORTED_EXT.some((e) => l.includes(` ${e} `))) { removed.push(l); return "-- (teste) " + l; } return l; }).join("\n");
const db = await newDb(); await scaffold(db);
const t0 = Date.now(); await db.exec(sql);
console.log(`baseline executado inteiro em ${((Date.now() - t0) / 1000).toFixed(1)} s; extensões substituídas por stub: ${removed.length}`);
const run = async (file) => (await db.exec(file)).at(-1).rows[0]?.r ?? null;
const prod = (name) => JSON.parse(fs.readFileSync(path.join(prodDir, `${name}.out.json`), "utf8"));
const report = {}; let differences = 0;
const diff = (label, a, b) => {
  const A = new Set(a || []), B = new Set(b || []);
  const miss = [...A].filter((x) => !B.has(x)), extra = [...B].filter((x) => !A.has(x));
  report[label] = { prod: A.size, novo: B.size, so_prod: miss.length, so_novo: extra.length };
  if (miss.length || extra.length) { differences++; report[label].ex = { so_prod: miss.slice(0, 3).map((s) => s.slice(0, 300)), so_novo: extra.slice(0, 3).map((s) => s.slice(0, 300)) }; }
};
const asText = (x) => typeof x === "string" ? x : JSON.stringify(x);
for (const name of ["a", "b", "c", "d", "p"]) {
  const N = await run(fs.readFileSync(path.join(extract, `${name}.sql`), "utf8")), P = prod(name);
  for (const k of Object.keys(P)) diff(`${name}.${k}`, (P[k] || []).map(asText), (N?.[k] || []).map(asText));
}
diff("views", (prod("v") || []).map((x) => x.ddl), ((await run(fs.readFileSync(path.join(extract, "v.sql"), "utf8"))) || []).map((x) => x.ddl));
const template = fs.readFileSync(path.join(extract, "functions.sql.tpl"), "utf8");
const P = [], N = [];
for (let i = 0; fs.existsSync(path.join(prodDir, `fn${i}.out.json`)); i++) P.push(...(prod(`fn${i}`) || []));
for (let i = 0; ; i++) {
  const batch = await run(template.replace("__LO__", String(i * 260)).replace("__HI__", String((i + 1) * 260)));
  if (!batch) break; N.push(...batch);
}
// O lote por oid muda entre bancos; compara o conjunto inteiro.
diff("functions", P.map((x) => x.sig + "\n" + x.ddl), N.map((x) => x.sig + "\n" + x.ddl));
console.log(JSON.stringify(report, null, 1));
console.log(differences ? `${differences} seções com diferença: conferir se são só as esperadas (extensões e formatação de CHECK).` : "catálogo idêntico");
