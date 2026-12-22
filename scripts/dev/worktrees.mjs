#!/usr/bin/env node
// Gerenciador de Git Worktrees do Union World. Sem dependências.
//   node scripts/dev/worktrees.mjs audit          situação de cada worktree (somente leitura)
//   node scripts/dev/worktrees.mjs new <branch>   cria worktree em <repo>-wt/<slug> (branch nova parte de origin/main)
//   node scripts/dev/worktrees.mjs sync           fetch --prune e atualiza a main (sem checkout, nunca toca em árvore em uso)
//   node scripts/dev/worktrees.mjs session        audit + sync, nunca falha e nunca exclui (hook SessionStart)
//   node scripts/dev/worktrees.mjs clean          simula a limpeza (nenhuma operação); com --apply remove só os concluídos
// Regra inviolável: nunca usa --force, nunca apaga branch, nunca descarta alteração.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { existsSync, readdirSync, statSync } from "node:fs";

const git = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return null; } };
const norm = (p) => path.resolve(p).replace(/\\/g, "/").toLowerCase();

const commonDir = path.resolve(git(["rev-parse", "--git-common-dir"], process.cwd()));
const primary = path.dirname(commonDir);
const wtRoot = process.env.UW_WORKTREES_DIR || `${primary}-wt`;
const PROTECTED = new Set(["main", "master"]);

function listWorktrees() {
  const out = git(["worktree", "list", "--porcelain"], primary);
  return out.split(/\r?\n\r?\n/).filter(Boolean).map((blk) => {
    const w = { locked: false, prunable: false, detached: false };
    for (const line of blk.split(/\r?\n/)) {
      const [k, ...v] = line.split(" ");
      if (k === "worktree") w.path = path.resolve(v.join(" "));
      else if (k === "branch") w.branch = v.join(" ").replace("refs/heads/", "");
      else if (k === "HEAD") w.head = v[0];
      else if (k === "detached") w.detached = true;
      else if (k === "locked") w.locked = true;
      else if (k === "prunable") w.prunable = true;
    }
    w.primary = norm(w.path) === norm(primary);
    return w;
  });
}

function inspect(w) {
  const r = { ...w, dirty: null, unpushed: null, merged: null, note: [] };
  if (!existsSync(w.path)) { r.note.push("pasta ausente"); return r; }
  const st = tryGit(["status", "--porcelain", "--untracked-files=all"], w.path);
  r.dirty = st === null ? true : st.length > 0;
  if (!w.branch) { r.unpushed = true; r.note.push("HEAD destacado"); return r; }
  const up = tryGit(["rev-parse", "--abbrev-ref", `${w.branch}@{upstream}`], primary);
  if (!up) { r.unpushed = true; r.note.push("sem upstream"); }
  else r.unpushed = Number(tryGit(["rev-list", "--count", `${up}..${w.branch}`], primary) || 1) > 0;
  return r;
}

// Entradas ignoradas que não são descartáveis (chaves, local.properties, estado local etc.).
const DISPOSABLE = /^(node_modules|dist[^/]*|coverage|test-results|playwright-report|\.playwright-mcp|\.tmp-[^/]*|\.claude\/metrics|\.vite)\/?$/;
function relevantIgnored(dir) {
  const out = tryGit(["status", "--ignored", "--porcelain", "--untracked-files=normal"], dir);
  if (out === null) return ["(não foi possível verificar)"];
  return out.split(/\r?\n/).filter((l) => l.startsWith("!! ")).map((l) => l.slice(3)).filter((f) => !DISPOSABLE.test(f));
}

// Sessão ativa: arquivo alterado recentemente (ignora node_modules/.git/dist*), lock do git ou dúvida.
const ACTIVE_HOURS = Number(process.env.UW_ACTIVE_HOURS ?? 6);
function recentlyActive(dir) {
  const limit = Date.now() - ACTIVE_HOURS * 3600e3;
  const gitDir = tryGit(["rev-parse", "--absolute-git-dir"], dir);
  if (!gitDir || existsSync(path.join(gitDir, "index.lock"))) return true;
  let seen = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".git" || e.name === "node_modules" || /^dist/.test(e.name)) continue;
      const f = path.join(d, e.name);
      if (++seen > 60000) return true;
      if (statSync(f).mtimeMs > limit) return true;
      if (e.isDirectory() && walk(f)) return true;
    }
    return false;
  };
  try { return walk(dir); } catch { return true; }
}

function isMerged(branch) {
  try { execFileSync("git", ["merge-base", "--is-ancestor", branch, "origin/main"], { cwd: primary, stdio: "ignore" }); return true; }
  catch { return false; }
}

function audit() {
  const rows = listWorktrees().map((w) => {
    const r = inspect(w);
    r.merged = r.branch ? isMerged(r.branch) : false;
    return r;
  });
  for (const r of rows) {
    const flags = [
      r.primary ? "PRINCIPAL" : norm(r.path).startsWith(norm(wtRoot) + "/") ? "padrão" : "FORA DO PADRÃO",
      r.dirty ? "ALTERAÇÕES" : "limpo",
      r.unpushed ? "NÃO ENVIADO" : "enviado",
      r.merged ? "mesclado" : "aberto",
      r.locked ? "bloqueado" : null,
      ...r.note,
    ].filter(Boolean);
    console.log(`${r.branch ?? "(destacado)"}\n  ${r.path}\n  ${flags.join(" | ")}`);
  }
  return rows;
}

function sync() {
  git(["fetch", "--prune", "origin"], primary);
  const wts = listWorktrees();
  const mainWt = wts.find((w) => w.branch === "main");
  if (!mainWt) {
    git(["fetch", "origin", "main:main"], primary);
    console.log("main local atualizada (fast-forward, sem checkout).");
  } else {
    console.log(`main está em uso em ${mainWt.path}: não alterada (atualize ali, com a árvore limpa).`);
  }
  for (const w of wts) {
    if (!w.branch || PROTECTED.has(w.branch)) continue;
    const behind = tryGit(["rev-list", "--count", `${w.branch}..origin/main`], primary);
    console.log(`${w.branch}: ${behind} commit(s) atrás da origin/main (integrar só por decisão do dono da branch).`);
  }
}

function create(branch) {
  if (!branch) throw new Error("uso: new <branch>");
  git(["fetch", "origin", "main"], primary);
  const dir = path.join(wtRoot, branch.replace(/^(feat|fix|chore|docs|test|refactor)\//, "").replace(/[^\w.-]+/g, "-"));
  if (existsSync(dir)) throw new Error(`já existe: ${dir}`);
  const exists = tryGit(["rev-parse", "--verify", `refs/heads/${branch}`], primary) !== null;
  const remote = tryGit(["rev-parse", "--verify", `refs/remotes/origin/${branch}`], primary) !== null;
  const args = exists ? ["worktree", "add", dir, branch]
    : remote ? ["worktree", "add", "--track", "-b", branch, dir, `origin/${branch}`]
    : ["worktree", "add", "-b", branch, dir, "origin/main"];
  git(args, primary);
  console.log(`worktree criado: ${dir}`);
  console.log("node_modules não é compartilhado: rode `npm ci` nele.");
}

function clean(apply) {
  git(["fetch", "--prune", "origin"], primary); // atualiza refs; não limpa nada
  const stashes = tryGit(["stash", "list"], primary) ?? "";
  let n = 0;
  for (const w of listWorktrees()) {
    if (w.primary || !w.branch || PROTECTED.has(w.branch)) continue;
    const r = inspect(w);
    const why = [];
    if (r.dirty !== false) why.push("alterações pendentes ou estado desconhecido");
    if (r.unpushed !== false) why.push("commits não enviados");
    if (!isMerged(w.branch)) why.push("branch não mesclada na main");
    if (w.locked) why.push("bloqueado");
    if (stashes.includes(`on ${w.branch}:`)) why.push("tem stash");
    if (!why.length) {
      const ign = relevantIgnored(w.path);
      if (ign.length) why.push(`arquivos locais ignorados: ${ign.slice(0, 3).join(", ")}`);
      if (recentlyActive(w.path)) why.push(`atividade nas últimas ${ACTIVE_HOURS}h (possível sessão ativa)`);
    }
    if (why.length) { console.log(`MANTER  ${w.path} — ${why.join("; ")}`); continue; }
    n++;
    if (!apply) { console.log(`REMOVERIA ${w.path} (concluído: limpo, enviado, mesclado, ocioso)`); continue; }
    try {
      git(["worktree", "remove", w.path], primary); // sem --force: o git recusa se houver qualquer alteração
      console.log(`REMOVIDO ${w.path} (a branch ${w.branch} foi preservada)`);
    } catch (e) {
      n--;
      console.log(`MANTER  ${w.path} — o git recusou a remoção: ${e.stderr?.toString().trim() || e.message}`);
    }
  }
  if (apply) git(["worktree", "prune"], primary); // só metadado de pasta já inexistente
  console.log(apply ? `${n} removido(s).` : `${n} candidato(s). Nada foi alterado; use --apply para remover.`);
}

function session() {
  try { audit(); } catch (e) { console.log(`audit indisponível: ${e.message}`); }
  try { sync(); } catch (e) { console.log(`sync indisponível: ${e.message}`); }
}

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === "audit") audit();
  else if (cmd === "new") create(arg);
  else if (cmd === "sync") sync();
  else if (cmd === "session") session();
  else if (cmd === "clean") clean(process.argv.includes("--apply"));
  else console.log("uso: worktrees.mjs audit | new <branch> | sync | session | clean [--apply]");
} catch (e) {
  console.error(`erro: ${e.stderr?.toString().trim() || e.message}`);
  process.exit(1);
}
