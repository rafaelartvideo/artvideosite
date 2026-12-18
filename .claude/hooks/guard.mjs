#!/usr/bin/env node
// PreToolUse: bloqueia operações críticas sem autorização do responsável e permite limpeza segura de artefatos gerados.
// Exit 2 = bloqueado (o motivo vai para o stderr). Regras em guard-lib.mjs; autorizações em authorize.mjs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, guardHome } from "./guard-lib.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const result = evaluate(input, { projectDir, home: guardHome(), now: Date.now() });
if (result.decision === "deny") {
  process.stderr.write(`Bloqueado pelo hook do Union World: ${result.reason}\nSe a operação foi autorizada, o responsável cria a autorização no terminal dele: node .claude/hooks/authorize.mjs --help\n`);
  process.exit(2);
}
process.exit(0);
