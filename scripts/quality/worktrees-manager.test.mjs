import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const script = path.resolve("scripts/dev/worktrees.mjs");
const g = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const run = (cwd, env, ...a) => execFileSync("node", [script, ...a], { cwd, encoding: "utf8", env: { ...process.env, ...env } });

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "uw-wt-"));
  const origin = path.join(root, "origin.git");
  const primary = path.join(root, "repo");
  g(root, "init", "-q", "--bare", "-b", "main", origin);
  g(root, "clone", "-q", origin, primary);
  g(primary, "config", "user.email", "t@t"); g(primary, "config", "user.name", "t");
  writeFileSync(path.join(primary, ".gitignore"), "node_modules/\nlocal.properties\n");
  writeFileSync(path.join(primary, "a.txt"), "a");
  g(primary, "add", "-A"); g(primary, "commit", "-qm", "base"); g(primary, "push", "-q", "origin", "main");
  const wt = (name, { push = true, commit = false } = {}) => {
    const dir = path.join(`${primary}-wt`, name);
    g(primary, "worktree", "add", "-q", "-b", name, dir, "main");
    if (commit) { writeFileSync(path.join(dir, `${name}.txt`), "x"); g(dir, "add", "-A"); g(dir, "commit", "-qm", name); }
    if (push) g(dir, "push", "-q", "-u", "origin", name);
    return dir;
  };
  return { root, primary, wt, env: { UW_ACTIVE_HOURS: "0" } };
}

test("clean sem --apply não altera nada, nem prune", () => {
  const f = fixture();
  try {
    const ok = f.wt("done");
    const gone = f.wt("gone");
    rmSync(gone, { recursive: true, force: true });
    const before = g(f.primary, "worktree", "list", "--porcelain");
    const out = run(f.primary, f.env, "clean");
    assert.match(out, /REMOVERIA .*done/);
    assert.equal(g(f.primary, "worktree", "list", "--porcelain"), before);
    assert.ok(existsSync(ok));
    run(f.primary, f.env, "clean", "--apply");
    assert.ok(!existsSync(ok), "concluído é removido com --apply");
    assert.match(g(f.primary, "branch", "--list", "done"), /done/, "branch preservada");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("clean --apply preserva tudo que não é comprovadamente concluído", () => {
  const f = fixture();
  try {
    const dirty = f.wt("dirty"); writeFileSync(path.join(dirty, "novo.txt"), "wip");
    const unpushed = f.wt("unpushed", { push: false });
    const unmerged = f.wt("unmerged", { commit: true });
    const ignored = f.wt("ignored"); writeFileSync(path.join(ignored, "local.properties"), "sdk");
    const locked = f.wt("locked"); g(f.primary, "worktree", "lock", locked);
    const stashed = f.wt("stashed"); writeFileSync(path.join(stashed, "a.txt"), "mod"); g(stashed, "stash", "push", "-q");
    const out = run(f.primary, f.env, "clean", "--apply");
    for (const d of [dirty, unpushed, unmerged, ignored, locked, stashed]) assert.ok(existsSync(d), `preservado: ${d}\n${out}`);
    assert.match(readFileSync(path.join(ignored, "local.properties"), "utf8"), /sdk/);
    assert.ok(existsSync(f.primary));
    assert.match(out, /0 removido/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("clean --apply preserva worktree com atividade recente (sessão ativa)", () => {
  const f = fixture();
  try {
    const fresh = f.wt("fresh");
    const out = run(f.primary, { UW_ACTIVE_HOURS: "6" }, "clean", "--apply");
    assert.ok(existsSync(fresh));
    assert.match(out, /atividade/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("sync atualiza a main sem checkout e não toca na main em uso; session nunca falha", () => {
  const f = fixture();
  try {
    const other = path.join(f.root, "other");
    g(f.root, "clone", "-q", path.join(f.root, "origin.git"), other);
    g(other, "config", "user.email", "t@t"); g(other, "config", "user.name", "t");
    writeFileSync(path.join(other, "b.txt"), "b"); g(other, "add", "-A"); g(other, "commit", "-qm", "novo"); g(other, "push", "-q", "origin", "main");
    const before = g(f.primary, "rev-parse", "HEAD");
    run(f.primary, f.env, "sync");
    assert.equal(g(f.primary, "rev-parse", "HEAD"), before, "main em uso não muda");
    g(f.primary, "switch", "-q", "-c", "outra");
    run(f.primary, f.env, "sync");
    assert.equal(g(f.primary, "rev-parse", "main"), g(f.primary, "rev-parse", "origin/main"));
    assert.ok(run(f.primary, f.env, "session").includes("outra"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("hook SessionStart roda só session e o script nunca usa --force nem apaga branch", () => {
  const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8"));
  const cmds = settings.hooks.SessionStart.flatMap((h) => h.hooks.map((x) => x.command)).join("\n");
  assert.match(cmds, /worktrees\.mjs" session/);
  assert.doesNotMatch(cmds, /clean|--apply/);
  const src = readFileSync("scripts/dev/worktrees.mjs", "utf8");
  assert.ok(!/"--force"|"-f"|"-D"|"-d"|"branch", "-/.test(src));
});
