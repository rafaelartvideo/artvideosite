import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { evaluate } from "./guard-lib.mjs";

const project = mkdtempSync(path.join(tmpdir(), "uw-project-"));
for (const dir of ["dist", "dist-crm", "node_modules/.vite", "src"]) mkdirSync(path.join(project, dir), { recursive: true });
const home = mkdtempSync(path.join(tmpdir(), "uw-home-"));
const ctx = (extra = {}) => ({ projectDir: project, home, now: Date.now(), branch: "feat/x", tracked: (rel) => rel.startsWith("src"), ...extra });
const bash = (command, extra) => evaluate({ tool_name: "Bash", tool_input: { command } }, ctx(extra)).decision;

function authorize(...cli) {
  const result = spawnSync(process.execPath, [path.resolve(".claude/hooks/authorize.mjs"), ...cli], { env: { ...process.env, UNION_GUARD_HOME: home }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

test("rotina legítima continua liberada", () => {
  for (const command of ["npm run build:crm", "node --test src/a.test.mjs", "git add src && git commit -m 'x'", "git push -u origin feat/x", "gh pr create --draft --title x", "gh pr edit 12 --body y", "git merge origin/main", "supabase db push --dry-run"])
    assert.equal(bash(command), "allow", command);
});

test("limpeza só de diretórios gerados, dentro do projeto e sem arquivos rastreados", () => {
  for (const command of ["rm -rf dist", "rm -rf dist-crm dist", "rm -r node_modules/.vite", "Remove-Item -Recurse -Force dist-crm"]) assert.equal(bash(command), "allow", command);
  for (const command of ["rm -rf src", "rm -rf .", "rm -rf ..", "rm -rf /", "rm -rf node_modules", "rm -rf dist/../src", "rm -rf dist*", "rm -rf ~/Documentos", "rm -rf C:/Users/x", "rm -rf docs", "rm -rf $HOME", "rm -rf dist && rm -rf supabase"])
    assert.equal(bash(command), "deny", command);
  assert.equal(bash("rm -rf dist", { tracked: () => true }), "deny");
});

test("operações críticas continuam bloqueadas sem autorização", () => {
  for (const command of ["gh pr merge 338 --merge", "git push origin main", "git push origin HEAD:main", "git push --force origin feat/x", "git push -f", "git push origin --delete feat/x", "git reset --hard HEAD~1", "git clean -fd", "git checkout -- src", "supabase db push", "supabase db reset", "supabase functions deploy public-quote-intake", "supabase functions delete probe", "git commit --no-verify -m x", "npm publish", "gh api -X DELETE repos/a/b", "gh repo delete a/b"])
    assert.equal(bash(command), "deny", command);
  assert.equal(bash("git merge origin/feat/y", { branch: "main" }), "deny");
  assert.equal(evaluate({ tool_name: "mcp__supabase__execute_sql", tool_input: { query: "drop table x" } }, ctx()).decision, "deny");
  assert.equal(evaluate({ tool_name: "mcp__supabase__apply_migration", tool_input: { query: "select 1" } }, ctx()).decision, "deny");
});

test("autorização por tarefa tem escopo, prazo e uso limitado", () => {
  authorize("--op", "merge", "--prs", "338,339", "--ttl", "30", "--uses", "2");
  assert.equal(bash("gh pr merge 338 --merge"), "allow");
  assert.equal(bash("gh pr merge 339 --merge"), "allow");
  assert.equal(bash("gh pr merge 338 --merge"), "deny", "limite de usos esgotado");
  assert.equal(bash("gh pr merge 340 --merge"), "deny", "PR fora do escopo");
  assert.equal(bash("gh pr merge 339 --merge", { now: Date.now() + 31 * 60_000 }), "deny", "expirada");
  assert.equal(bash("git push origin main"), "deny", "merge não libera push para main");
  authorize("--op", "functions-deploy", "--functions", "public-quote-intake");
  assert.equal(bash("supabase functions deploy other-fn"), "deny");
  for (let i = 0; i < 5; i++) assert.equal(bash("supabase functions deploy public-quote-intake --no-verify-jwt"), "allow", "vale durante todo o pacote");
});

test("autorização adulterada ou criada pelo agente não vale", () => {
  const file = path.join(home, "authorizations.json");
  writeFileSync(file, "[]");
  authorize("--op", "db-push");
  const list = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(list.length, 1);
  list[0].expiresAt = new Date(Date.now() + 99 * 3600_000).toISOString();
  writeFileSync(file, JSON.stringify(list));
  assert.equal(bash("supabase db push"), "deny");
  writeFileSync(file, JSON.stringify([{ id: "x", op: "push-main", expiresAt: new Date(Date.now() + 3600_000).toISOString(), maxUses: 9, sig: "00" }]));
  assert.equal(bash("git push origin main"), "deny");
});

test("o agente não lê, escreve nem executa o mecanismo de autorização, nem edita o guard", () => {
  assert.equal(bash("node .claude/hooks/authorize.mjs --op merge --prs 1"), "deny");
  assert.equal(bash("cat ~/.union-world/guard.key"), "deny");
  for (const [tool, tool_input] of [["Read", { file_path: "C:/Users/x/.union-world/guard.key" }], ["Write", { file_path: path.join(project, ".claude/hooks/guard-lib.mjs") }], ["Edit", { file_path: path.join(project, ".claude/settings.json") }], ["Write", { file_path: path.join(project, ".env") }]])
    assert.equal(evaluate({ tool_name: tool, tool_input }, ctx()).decision, "deny", tool + JSON.stringify(tool_input));
  assert.equal(evaluate({ tool_name: "Write", tool_input: { file_path: path.join(project, "src/a.ts") } }, ctx()).decision, "allow");
});

test("texto que só menciona operações protegidas não é bloqueado", () => {
  for (const command of [
    "git commit -m 'docs: explica git push origin main e rm -rf src'",
    "gh pr create --title x --body \"não rode supabase db push nem gh pr merge\"",
    "echo \"git reset --hard\" > /dev/null",
    "cat <<'EOF' > nota.md\nnode .claude/hooks/authorize.mjs --op merge\ngit push --force\nEOF",
    "node -e \"console.log('supabase db reset')\"",
    "git push -u origin feat/x && gh pr ready 5",
  ]) assert.equal(bash(command), "allow", command);
  assert.equal(bash("git push --force origin feat/x"), "deny");
});

test("o runner devolve o código 2 ao bloquear", () => {
  const run = (command) => spawnSync(process.execPath, [path.resolve(".claude/hooks/guard.mjs")], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), env: { ...process.env, CLAUDE_PROJECT_DIR: project, UNION_GUARD_HOME: home }, encoding: "utf8" });
  assert.equal(run("git reset --hard").status, 2);
  assert.equal(run("npm run build:crm").status, 0);
});
