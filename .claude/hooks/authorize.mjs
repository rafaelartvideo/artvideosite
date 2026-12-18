#!/usr/bin/env node
// Executado SOMENTE pelo responsável, no terminal dele (no Claude Code: prefixo "!"). O guard recusa que o agente o execute.
// Cria autorizações com escopo, prazo e número de usos. Ficam em ~/.union-world, assinadas com chave local.
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { guardHome, readAuthorizations } from "./guard-lib.mjs";

const OPS = ["merge", "push-main", "db-push", "functions-deploy", "functions-delete", "merge-local-main"];
const args = process.argv.slice(2);
const get = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const home = guardHome();

if (args.includes("--help") || !args.length) {
  console.log(`Uso:
  node .claude/hooks/authorize.mjs --op merge --prs 338,339 [--ttl 120] [--uses 2]
  node .claude/hooks/authorize.mjs --op functions-deploy --functions service-order-tracking,public-quote-intake
  node .claude/hooks/authorize.mjs --op db-push | push-main | merge-local-main [--ttl 60]
  node .claude/hooks/authorize.mjs --list | --revoke-all
Operações: ${OPS.join(", ")}. TTL em minutos (padrão 240, máximo 480); vale para todos os comandos do escopo até expirar (--uses limita, se quiser).`);
  process.exit(0);
}
mkdirSync(home, { recursive: true });
const keyFile = path.join(home, "guard.key");
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
const key = readFileSync(keyFile);
const file = path.join(home, "authorizations.json");

if (args.includes("--list")) {
  console.log(JSON.stringify(readAuthorizations(home).map(({ sig, ...e }) => e), null, 2));
  process.exit(0);
}
if (args.includes("--revoke-all")) { writeFileSync(file, "[]"); console.log("Autorizações revogadas."); process.exit(0); }

const op = get("--op");
if (!OPS.includes(op)) { console.error("Operação inválida. Use --help."); process.exit(1); }
const ttl = Math.min(480, Math.max(1, Number(get("--ttl") || 240)));
const entry = { id: randomUUID(), op, expiresAt: new Date(Date.now() + ttl * 60_000).toISOString(), maxUses: Math.max(1, Number(get("--uses") || 100000)) };
if (op === "merge") { entry.prs = (get("--prs") || "").split(",").map((v) => v.trim()).filter(Boolean); if (!entry.prs.length) { console.error("Informe --prs."); process.exit(1); } }
if (op.startsWith("functions-")) { entry.functions = (get("--functions") || "").split(",").map((v) => v.trim()).filter(Boolean); if (!entry.functions.length) { console.error("Informe --functions."); process.exit(1); } }
const list = readAuthorizations(home).map(({ sig, ...e }) => e);
list.push(entry);
writeFileSync(file, JSON.stringify(list.map((e) => ({ ...e, sig: createHmac("sha256", key).update(JSON.stringify(e)).digest("hex") })), null, 2));
console.log(`Autorização criada: ${op} (${ttl} min, ${entry.maxUses} uso(s))${entry.prs ? " PRs " + entry.prs : ""}${entry.functions ? " funções " + entry.functions : ""}.`);
