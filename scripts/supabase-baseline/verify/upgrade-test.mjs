// Testa, num PGlite descartável, a estratégia de adoção do baseline num banco existente,
// o rollback do histórico e a criação de um banco novo a partir do baseline.
// uso: PGLITE_MODULE=... node scripts/supabase-baseline/verify/upgrade-test.mjs <extração de produção>
//   A extração precisa ter history.out.json (extract/history.sql) e os JSON do catálogo.
//   EXTRA_MIGRATION_ROOTS (opcional, separado por ";"): outras cópias do repositório cujas
//   migrations posteriores ao baseline também devem ser testadas (branches ainda não mescladas).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newDb, scaffold, UNSUPPORTED_EXT } from "./scaffold.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const extract = path.join(here, "..", "extract");
const [prodDir] = process.argv.slice(2);
if (!prodDir) { console.error("uso: node verify/upgrade-test.mjs <extração de produção>"); process.exit(2); }

const baselineName = fs.readdirSync("supabase/migrations").find((f) => f.endsWith("_production_baseline.sql"));
if (!baselineName) throw new Error("baseline não encontrado em supabase/migrations");
const BASELINE = baselineName.slice(0, 14);
const roots = [".", ...(process.env.EXTRA_MIGRATION_ROOTS || "").split(";").filter(Boolean)];
const NEW = new Map();
for (const root of roots) {
  const contracts = fs.existsSync(path.join(root, "supabase/tests")) ? fs.readdirSync(path.join(root, "supabase/tests")).filter((f) => f.endsWith(".sql")) : [];
  for (const file of fs.readdirSync(path.join(root, "supabase/migrations"))) {
    if (!file.endsWith(".sql") || file.slice(0, 14) <= BASELINE || NEW.has(file)) continue;
    const tests = contracts.filter((t) => fs.readFileSync(path.join(root, "supabase/tests", t), "utf8").split("\n")[0].includes(`Executar depois de ${file}`));
    NEW.set(file, { sql: path.join(root, "supabase/migrations", file), tests: tests.map((t) => path.join(root, "supabase/tests", t)) });
  }
}
const pendingFiles = [...NEW.keys()].sort();

const baseline = fs.readFileSync(path.join("supabase/migrations", baselineName), "utf8").split("\n")
  .map((l) => /^create extension/.test(l) && UNSUPPORTED_EXT.some((e) => l.includes(` ${e} `)) ? "-- (teste) " + l : l).join("\n");
const ok = (c, m) => { if (!c) throw new Error("FALHOU: " + m); console.log("ok -", m); };
const one = async (db, sql) => (await db.exec(sql)).at(-1).rows;
const template = fs.readFileSync(path.join(extract, "functions.sql.tpl"), "utf8");
const fingerprint = async (db) => {
  const h = crypto.createHash("sha256");
  for (const f of ["a", "b", "c", "d", "v"]) h.update(JSON.stringify((await one(db, fs.readFileSync(path.join(extract, `${f}.sql`), "utf8")))[0].r));
  for (let i = 0; ; i++) {
    const r = (await one(db, template.replace("__LO__", String(i * 260)).replace("__HI__", String((i + 1) * 260))))[0].r;
    if (!r) break; h.update(JSON.stringify(r));
  }
  return h.digest("hex").slice(0, 16);
};
const histHash = async (db) => (await one(db, "select md5(string_agg(version||'|'||coalesce(name,'')||'|'||coalesce(array_to_string(statements,'§'),''), ',' order by version)) h, count(*)::int n from supabase_migrations.schema_migrations"))[0];
const applyNew = async (db) => {
  for (const file of pendingFiles) {
    const { sql, tests } = NEW.get(file);
    await db.exec(fs.readFileSync(sql, "utf8")); ok(true, `migration ${file.slice(0, 14)} aplicada`);
    for (const t of tests) { await db.exec(fs.readFileSync(t, "utf8")); ok(true, `contrato ${path.basename(t)} passou`); }
  }
};
const remote = JSON.parse(fs.readFileSync(path.join(prodDir, "history.out.json"), "utf8"));

console.log(`== 1. Banco existente (produção simulada: baseline + histórico atual de ${remote.length} registros)`);
const db = await newDb(); await scaffold(db); await db.exec(baseline);
await db.exec(`create schema supabase_migrations; create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text, created_by text, idempotency_key text, rollback text[]);`);
for (let i = 0; i < remote.length; i += 200) await db.query(`insert into supabase_migrations.schema_migrations (version, name, statements) select v, n, array['-- sql original ' || v] from json_to_recordset($1::json) as x(v text, n text)`, [JSON.stringify(remote.slice(i, i + 200))]);
const before = await fingerprint(db); const h0 = await histHash(db); ok(h0.n === remote.length, `histórico original com ${remote.length} registros`);

console.log("== 2. Adoção (só histórico)");
await db.exec(fs.readFileSync(path.join(here, "..", "adopt.sql"), "utf8"));
const after = await fingerprint(db); ok(before === after, `schema idêntico antes e depois da adoção (${after})`);
const h1 = await histHash(db); ok(h1.n === 1, "histórico ativo só com o baseline");
ok((await one(db, "select count(*)::int n from supabase_migrations.schema_migrations_pre_baseline"))[0].n === remote.length, "cópia integral do histórico preservada");
const local = [BASELINE, ...pendingFiles.map((f) => f.slice(0, 14))];
const hist = (await one(db, "select version from supabase_migrations.schema_migrations")).map((r) => r.version);
ok(hist.filter((v) => !local.includes(v)).length === 0, "nenhuma versão remota sem arquivo local (db push não exige repair extra)");
const pending = local.filter((v) => !hist.includes(v));
ok(JSON.stringify(pending) === JSON.stringify(pendingFiles.map((f) => f.slice(0, 14))), `pendentes = só as posteriores ao baseline: ${pending.join(", ") || "nenhuma"}`);

console.log("== 3. Migrations posteriores sobre o banco adotado");
await applyNew(db);
for (const v of pending) await db.query("insert into supabase_migrations.schema_migrations (version, name) values ($1, 'nova')", [v]);

console.log("== 4. Rollback do histórico");
await db.exec(fs.readFileSync(path.join(here, "..", "rollback.sql"), "utf8"));
const h2 = await histHash(db); ok(h2.h === h0.h && h2.n === remote.length, "histórico restaurado byte a byte (md5 igual ao original)");

console.log("== 5. Banco novo do zero (baseline + migrations posteriores)");
const fresh = await newDb(); await scaffold(fresh); await fresh.exec(baseline);
ok((await fingerprint(fresh)) === before, "banco novo com o mesmo catálogo do banco existente");
await applyNew(fresh);
console.log("TUDO OK");
