#!/usr/bin/env node
// Status line: modelo, branch, alterações locais, contexto usado e custo ESTIMADO de API.
// "API est." é o custo que o mesmo uso teria a preço de lista da API. Não é cobrança da assinatura Claude Pro.
// Registra uma amostra por minuto em .claude/metrics/ (ao lado deste script; ignorado pelo git).
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const model = input.model?.display_name ?? "modelo?";
const pct = Math.round(Number(input.context_window?.used_percentage ?? 0));
const cost = Number(input.cost?.total_cost_usd ?? 0);

// O diretório atual da sessão pode estar fora do repositório (ex.: o cofre Obsidian).
// Nesse caso a branch vem da raiz do projeto, em vez de exibir "sem-git".
const candidates = [
  input.workspace?.current_dir,
  input.cwd,
  input.workspace?.project_dir,
  process.env.CLAUDE_PROJECT_DIR,
  process.cwd(),
].filter(Boolean);
const git = (dir, args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
let branch = "sem-git";
let repoDir = null;
for (const dir of candidates) {
  const result = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (result.status === 0 && result.stdout.trim()) {
    branch = result.stdout.trim();
    repoDir = dir;
    break;
  }
}
const dirty = repoDir ? git(repoDir, ["status", "--porcelain"]).stdout.split("\n").filter(Boolean).length : 0;

process.stdout.write(`${model} · ${branch}${dirty ? `*${dirty}` : ""} · contexto ${pct}% · API est. $${cost.toFixed(2)}`);

try {
  // Pasta de métricas relativa a este arquivo (.claude/hooks/ -> .claude/metrics/).
  const dir = fileURLToPath(new URL("../metrics/", import.meta.url));
  const marker = dir + ".last";
  const now = Date.now();
  // O marcador guarda o horário da última amostra. (Gravar texto vazio não atualiza a data
  // do arquivo no Windows, o que fazia registrar uma amostra a cada atualização da barra.)
  let last = 0;
  try { last = Number(readFileSync(marker, "utf8")) || 0; } catch {}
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
    writeFileSync(marker, String(now));
  }
} catch {
  // Monitoramento nunca deve quebrar a barra de status.
}
