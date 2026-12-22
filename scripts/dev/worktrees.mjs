#!/usr/bin/env node
// Gerenciador de Git Worktrees do Union World. Sem dependências.
//   node scripts/dev/worktrees.mjs audit          situação de cada worktree (somente leitura)
//   node scripts/dev/worktrees.mjs new <branch>   cria worktree em <repo>-wt/<slug> (branch nova parte de origin/main)
//   node scripts/dev/worktrees.mjs sync           fetch --prune e fast-forward da main (nunca toca em árvore suja)
//   node scripts/dev/worktrees.mjs clean          simula a limpeza; com --apply remove os concluídos
// Regra inviolável: nunca usa --force, nunca apaga branch, nunca descarta alteração.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";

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
  } else if (inspect(mainWt).dirty) {
    console.log(`main está em ${mainWt.path} com alterações: não atualizada.`);
  } else {
    git(["merge", "--ff-only", "origin/main"], mainWt.path);
    console.log(`main atualizada em ${mainWt.path}.`);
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
  git(["fetch", "--prune", "origin"], primary);
  let n = 0;
  for (const w of listWorktrees()) {
    if (w.primary || !w.branch || PROTECTED.has(w.branch)) continue;
    const r = inspect(w);
    const merged = isMerged(w.branch);
    const stash = (tryGit(["stash", "list"], primary) || "").includes(`on ${w.branch}:`);
    const why = [];
    if (r.dirty !== false) why.push("alterações pendentes");
    if (r.unpushed !== false) why.push("commits não enviados");
    if (!merged) why.push("branch não mesclada na main");
    if (w.locked) why.push("bloqueado (sessão ativa)");
    if (stash) why.push("tem stash");
    if (why.length) { console.log(`MANTER  ${w.path} — ${why.join(", ")}`); continue; }
    n++;
    if (!apply) { console.log(`REMOVERIA ${w.path} (concluído: limpo, enviado e mesclado)`); continue; }
    git(["worktree", "remove", w.path], primary); // sem --force: falha se houver qualquer alteração
    console.log(`REMOVIDO ${w.path} (a branch ${w.branch} foi preservada)`);
  }
  git(["worktree", "prune"], primary);
  console.log(apply ? `${n} removido(s).` : `${n} candidato(s). Use --apply para remover.`);
}

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === "audit") audit();
  else if (cmd === "new") create(arg);
  else if (cmd === "sync") sync();
  else if (cmd === "clean") clean(process.argv.includes("--apply"));
  else console.log("uso: worktrees.mjs audit | new <branch> | sync | clean [--apply]");
} catch (e) {
  console.error(`erro: ${e.stderr?.toString().trim() || e.message}`);
  process.exit(1);
}
