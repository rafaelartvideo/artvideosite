#!/usr/bin/env node
// PostToolUse (Edit|Write): validação rápida de sintaxe para JavaScript/MJS.
// TypeScript/TSX não é verificado aqui (use npm run build:crm / build:site).
// Caminhos relativos são resolvidos a partir do cwd informado pelo próprio Claude Code, não do cwd do processo.
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const raw = String(input.tool_input?.file_path ?? "");
const path = raw ? resolve(input.cwd ?? process.cwd(), raw) : "";

// Só valida arquivos existentes: caminho inexistente não é erro de sintaxe.
if (/\.(mjs|js)$/i.test(path) && existsSync(path)) {
  const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(`Erro de sintaxe em ${path}. Corrija antes de continuar:\n${result.stderr}`);
    process.exit(2);
  }
}

process.exit(0);
