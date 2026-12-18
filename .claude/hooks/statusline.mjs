#!/usr/bin/env node
// Status line: modelo, branch, alterações locais, contexto usado e custo ESTIMADO de API.
// "API est." é o custo que o mesmo uso teria a preço de lista da API. Não é cobrança da assinatura Claude Pro.
// Registra uma amostra por minuto em .claude/metrics/ (ao lado deste script; ignorado pelo git).
import { readFileSync, mkdirSync, appendFileSync, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const cwd = input.workspace?.current_dir ?? input.cwd ?? process.cwd();
const model = input.model?.display_name ?? "modelo?";
const pct = Math.round(Number(input.context_window?.used_percentage ?? 0));
const cost = Number(input.cost?.total_cost_usd ?? 0);

const git = (args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim() || "sem-git";
const dirty = git(["status", "--porcelain"]).stdout.split("\n").filter(Boolean).length;

process.stdout.write(`${model} · ${branch}${dirty ? `*${dirty}` : ""} · contexto ${pct}% · API est. $${cost.toFixed(2)}`);

try {
  // Pasta de métricas relativa a este arquivo (.claude/hooks/ -> .claude/metrics/).
  const dir = fileURLToPath(new URL("../metrics/", import.meta.url));
  const marker = dir + ".last";
  const now = Date.now();
  const last = existsSync(marker) ? statSync(marker).mtimeMs : 0;
  if (now - last > 60_000) {
    mkdirSync(dir, { recursive: true });
    appendFileSync(dir + "context-usage.jsonl", JSON.stringify({
      ts: new Date(now).toISOString(),
      model,
      branch,
      context_pct: pct,
      input_tokens: input.context_window?.total_input_tokens ?? null,
      output_tokens: input.context_window?.total_output_tokens ?? null,
      api_cost_usd_estimated: cost,
      note: "estimativa a preço de lista da API; não é cobrança da assinatura",
    }) + "\n");
    appendFileSync(marker, "");
  }
} catch {
  // Monitoramento nunca deve quebrar a barra de status.
}
