// Extrai do baseline de produção as tabelas e rotinas do Financeiro usadas pela confirmação do Uni,
// para o fixture exercitar as regras reais (não uma imitação). Uso: node ... > finance.sql
import { readFileSync } from "node:fs";

const source = readFileSync("supabase/migrations/20261218150000_production_baseline.sql", "utf8").replace(/\r/g, "");
const tables = ["settings", "accounts", "categories", "cost_centers", "payment_methods", "entries", "installments", "allocations", "events", "settlements", "movements", "cash_sessions"];
const out = [];
for (const name of tables) {
  const create = source.match(new RegExp(`^create table public\\.financial_${name} \\(.*\\);$`, "m"));
  if (!create) throw new Error("tabela ausente no baseline: financial_" + name);
  out.push(create[0]);
  out.push(...(source.match(new RegExp(`^alter table only public\\.financial_${name} alter column \\S+ set default .*;$`, "gm")) || []));
}
for (const name of ["private.current_financial_cash_session", "private.finance_post_settlement_movements", "public.save_financial_entry", "public.register_financial_settlement"]) {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  const end = source.indexOf("$function$;", start);
  if (start < 0 || end < 0) throw new Error("função ausente no baseline: " + name);
  out.push(source.slice(start, end + "$function$;".length));
}
process.stdout.write(out.join("\n") + "\n");
