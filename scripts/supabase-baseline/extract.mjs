// Extrai do catálogo do banco (somente leitura) o JSON usado por assemble.mjs.
// uso: SUPABASE_DB_URL=... node scripts/supabase-baseline/extract.mjs <pasta de saída>
// A conexão é aberta com default_transaction_read_only=on: nenhuma consulta pode gravar.
// Requer psql no PATH. A URL do banco nunca é impressa nem gravada.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [out] = process.argv.slice(2);
const url = process.env.SUPABASE_DB_URL;
if (!out || !url) {
  console.error("uso: SUPABASE_DB_URL=<conexão> node scripts/supabase-baseline/extract.mjs <pasta de saída>");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env, PGOPTIONS: `${process.env.PGOPTIONS ?? ""} -c default_transaction_read_only=on`.trim() };
const query = (sql) => execFileSync("psql", ["-X", "-A", "-t", "-q", "-v", "ON_ERROR_STOP=1", "-d", url], {
  input: sql, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
}).trim();
const save = (name, text) => {
  const value = text ? JSON.parse(text) : null;
  fs.writeFileSync(path.join(out, `${name}.out.json`), JSON.stringify(value));
  return value;
};

for (const name of ["a", "b", "c", "d", "p", "v", "history"]) {
  const value = save(name, query(fs.readFileSync(path.join(here, "extract", `${name}.sql`), "utf8")));
  console.log(name, value ? "ok" : "vazio");
}
// Funções em lotes de 260 (o texto de cada uma pode ser grande).
const template = fs.readFileSync(path.join(here, "extract", "functions.sql.tpl"), "utf8");
for (let batch = 0; ; batch++) {
  const sql = template.replace("__LO__", String(batch * 260)).replace("__HI__", String((batch + 1) * 260));
  const value = save(`fn${batch}`, query(sql));
  console.log(`fn${batch}`, value ? value.length : 0);
  if (!value) { fs.rmSync(path.join(out, `fn${batch}.out.json`)); break; }
}
