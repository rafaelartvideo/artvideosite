// Regras do guard do Union World, separadas do runner para poderem ser testadas.
// evaluate() é puro em relação ao agente: decide só com a entrada, o contexto e as autorizações assinadas.
import { createHmac, timingSafeEqual } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const PROTECTED_BRANCHES = new Set(["main", "master"]);

// Únicos diretórios que a limpeza pode remover: gerados pelo build, caches e temporários de teste.
export const CLEANABLE_DIRS = [
  "dist", "dist-crm", "dist-site", "node_modules/.vite", "coverage", "test-results",
  "playwright-report", ".playwright-mcp", ".claude/metrics",
];

export function guardHome(env = process.env) {
  return env.UNION_GUARD_HOME || path.join(homedir(), ".union-world");
}

const norm = (value) => String(value).replace(/\\/g, "/").toLowerCase();

// ---------- autorizações por tarefa (criadas só pelo responsável, fora do agente) ----------
const sign = (key, payload) => createHmac("sha256", key).update(payload).digest("hex");

export function readAuthorizations(home, now = Date.now()) {
  try {
    const key = readFileSync(path.join(home, "guard.key"));
    const file = JSON.parse(readFileSync(path.join(home, "authorizations.json"), "utf8"));
    const used = existsSync(path.join(home, "authorizations.used.json"))
      ? JSON.parse(readFileSync(path.join(home, "authorizations.used.json"), "utf8")) : {};
    return (Array.isArray(file) ? file : []).filter((entry) => {
      const { sig, ...body } = entry;
      const expected = sign(key, JSON.stringify(body));
      const a = Buffer.from(String(sig || ""), "hex"); const b = Buffer.from(expected, "hex");
      return a.length === b.length && timingSafeEqual(a, b)
        && Date.parse(entry.expiresAt) > now && (used[entry.id] || 0) < (entry.maxUses || 1);
    });
  } catch { return []; }
}

function consume(home, id) {
  const file = path.join(home, "authorizations.used.json");
  let used = {};
  try { used = JSON.parse(readFileSync(file, "utf8")); } catch { /* primeiro uso */ }
  used[id] = (used[id] || 0) + 1;
  mkdirSync(home, { recursive: true });
  writeFileSync(file, JSON.stringify(used));
}

function authorized(ctx, op, scopeKey, scopeValue) {
  const entry = readAuthorizations(ctx.home, ctx.now).find((item) => item.op === op
    && (!scopeKey || (Array.isArray(item[scopeKey]) && item[scopeKey].map(String).includes(String(scopeValue)))));
  if (!entry) return false;
  if (ctx.consume !== false) consume(ctx.home, entry.id);
  return true;
}

// ---------- limpeza segura ----------
function currentBranch(ctx) {
  if (ctx.branch !== undefined) return ctx.branch;
  try { return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: ctx.projectDir, encoding: "utf8" }).trim(); }
  catch { return ""; }
}

function hasTrackedFiles(ctx, rel) {
  if (ctx.tracked) return ctx.tracked(rel);
  try { return execFileSync("git", ["ls-files", "--", rel], { cwd: ctx.projectDir, encoding: "utf8" }).trim().length > 0; }
  catch { return true; } // na dúvida, trata como rastreado
}

/** Valida alvos de rm/Remove-Item: só diretórios geradores permitidos, dentro do projeto, sem arquivos rastreados. */
export function checkCleanTargets(targets, ctx) {
  if (!targets.length) return "informe o diretório gerado a limpar.";
  const root = path.resolve(ctx.projectDir);
  for (const raw of targets) {
    if (/[*?$`~;&|<>(){}\[\]!]/.test(raw)) return `caminho com curinga ou expansão não é permitido (${raw}).`;
    const abs = path.resolve(root, raw);
    const rel = norm(path.relative(root, abs));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return `fora do projeto (${raw}).`;
    const allowed = CLEANABLE_DIRS.find((dir) => rel === dir || rel.startsWith(dir + "/"));
    if (!allowed) return `${raw} não é um diretório gerado permitido (${CLEANABLE_DIRS.join(", ")}).`;
    if (existsSync(abs)) {
      const real = norm(path.relative(realpathSync(root), realpathSync(abs)));
      if (real.startsWith("..") || !CLEANABLE_DIRS.some((dir) => real === dir || real.startsWith(dir + "/"))) {
        return `o caminho real de ${raw} sai dos diretórios permitidos.`;
      }
    }
    if (hasTrackedFiles(ctx, rel)) return `${raw} contém arquivos rastreados pelo git.`;
  }
  return "";
}

function segments(command) {
  return command.split(/&&|\|\||;|\n|\|/).map((part) => part.trim()).filter(Boolean);
}

// Parâmetros do Remove-Item que recebem um valor (o valor não é alvo de exclusão).
const VALUE_PARAMS = /^-(ErrorAction|EA|WarningAction|WA|InformationAction|IA|ErrorVariable|EV|WarningVariable|WV|InformationVariable|IV|OutVariable|OV|OutBuffer|OB|PipelineVariable|PV|Stream|Credential)$/i;
// Parâmetros que ampliam o alcance da exclusão com padrões: nunca permitidos na limpeza.
const SCOPE_PARAMS = /^-(Include|Exclude|Filter)$/i;
const PATH_PARAMS = /^-(Path|LiteralPath|PSPath|LP)$/i;

/** Extrai os alvos de um Remove-Item sem confundir valores de parâmetros (-ErrorAction SilentlyContinue) com caminhos. */
export function removeItemTargets(argText) {
  const tokens = argText.trim().split(/\s+/).filter(Boolean);
  const targets = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (SCOPE_PARAMS.test(token)) return { targets, error: `limpeza recusada: ${token} amplia o alcance da exclusão.` };
    if (VALUE_PARAMS.test(token)) { i++; continue; }
    if (PATH_PARAMS.test(token)) { if (tokens[i + 1]) targets.push(tokens[++i].replace(/^["']|["']$/g, "")); continue; }
    if (token.startsWith("-")) continue; // -Recurse, -Force, -Confirm:$false, -ErrorAction:Stop...
    targets.push(token.replace(/^["']|["']$/g, ""));
  }
  return { targets };
}

function cleanupVerdict(segment, ctx) {
  const rm = segment.match(/^rm\s+((?:-[a-zA-Z]+\s+)*)(.+)$/);
  if (rm) {
    const targets = rm[2].split(/\s+/).map((t) => t.replace(/^["']|["']$/g, "")).filter(Boolean);
    return checkCleanTargets(targets, ctx) || "ok";
  }
  const ps = segment.match(/^Remove-Item\b(.*)$/i);
  if (ps) {
    const parsed = removeItemTargets(ps[1]);
    if (parsed.error) return parsed.error;
    return checkCleanTargets(parsed.targets, ctx) || "ok";
  }
  return null;
}

const STRIP_HEREDOC = /<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1[ \t]*(?=\n|$)/g;
const STRIP_MESSAGES = /((?:^|\s)(?:-m|-am|--message|--body))(\s+|=)("[^"]*"|'[^']*')/g;
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
// Texto que não é executado (heredocs, mensagens de commit/PR) nunca dispara regra.
const withoutText = (command) => String(command ?? "").replace(STRIP_HEREDOC, "").replace(STRIP_MESSAGES, "$1$2''");

// ---------- merge rotineiro de PR (autorização permanente do responsável) ----------
// Um PR validado e pronto entra na main sem autorização individual. O que muda produção
// (banco, Edge Functions) ou o próprio ambiente (hooks, settings, workflows) continua exigindo
// autorização do responsável, porque depende de ordem de publicação ou de revisão humana.
const SENSITIVE_PR_PATHS = [
  [/^supabase\/migrations\//, "migrations do Supabase"],
  [/^supabase\/functions\/(?!.*\.test\.mjs$)/, "Edge Functions"],
  [/^\.claude\/(hooks\/|settings)/, "hooks e configuração do ambiente"],
  [/^\.github\/workflows\//, "workflows do GitHub Actions"],
];
const SECRET_PATH = /(^|\/)(\.env(\.[^/]*)?|credentials\.json|[^/]*\.pem|id_rsa[^/]*)$/i;
const PASSING = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

function readPullRequest(number, ctx) {
  if (ctx.prInfo) return ctx.prInfo(number);
  try {
    const raw = execFileSync("gh", ["pr", "view", String(number), "--json", "state,isDraft,mergeable,statusCheckRollup,files"],
      { cwd: ctx.projectDir, encoding: "utf8", timeout: 8000 });
    return JSON.parse(raw);
  } catch { return null; }
}

/** Devolve { reason, secret } quando o PR não pode entrar por merge rotineiro; null quando pode. */
export function routineMergeProblem(number, ctx) {
  const pr = readPullRequest(number, ctx);
  if (!pr) return { reason: "não foi possível consultar o PR no GitHub" };
  const files = (pr.files ?? []).map((file) => String(file.path ?? file));
  const secret = files.find((file) => SECRET_PATH.test(file) && !/\.example$/i.test(file));
  if (secret) return { reason: `o PR altera arquivo que parece conter segredo (${secret})`, secret: true };
  if (pr.state !== "OPEN") return { reason: "o PR não está aberto" };
  if (pr.isDraft) return { reason: "o PR está em rascunho" };
  if (pr.mergeable !== "MERGEABLE") return { reason: `o PR não está limpo para merge (${pr.mergeable ?? "indefinido"})` };
  const checks = pr.statusCheckRollup ?? [];
  if (!checks.length) return { reason: "o PR não tem checks aprovados" };
  const failing = checks.find((check) => !(check.status === "COMPLETED" && PASSING.has(check.conclusion))
    && !(check.state && PASSING.has(check.state)));
  if (failing) return { reason: `check pendente ou reprovado (${failing.name ?? failing.context ?? "sem nome"})` };
  if (files.length >= 100) return { reason: "o PR tem arquivos demais para verificar o que altera" };
  const sensitive = SENSITIVE_PR_PATHS.filter(([pattern]) => files.some((file) => pattern.test(file))).map(([, label]) => label);
  if (sensitive.length) return { reason: `o PR altera ${sensitive.join(", ")} e depende de ordem de publicação ou de revisão` };
  return null;
}

// ---------- análise por operação ----------
/** Avalia uma única operação (segmento) de um comando composto. Retorna o motivo do bloqueio ou "". */
function segmentVerdict(segment, ctx) {
  const fixed = [
    [/\bgit\s+push\b.*(\s--force(?![-\w])|\s-f\b|--force-with-lease)/, "push forçado não é permitido."],
    [/\bgit\b[^;&|\n]*--no-verify\b/, "--no-verify em comando git não é permitido."],
    [/\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-zA-Z]*f/, "reset --hard e clean -f podem apagar trabalho não commitado."],
    [/\bgit\s+checkout\s+--\s/, "checkout -- descarta alterações locais."],
    [/\bgit\s+stash\s+clear\b/, "stash clear descarta todos os stashes; confira o conteúdo e use drop em um específico."],
    [/\bgit\s+push\b.*(\s--delete\b|\s:[^\s]+)/, "exclusão de branch remota não é permitida."],
    [/\bgh\s+repo\s+delete\b/, "exclusão de repositório não é permitida."],
    [/\bsupabase\s+db\s+reset\b/, "supabase db reset apaga o banco e nunca é autorizável."],
    [/\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE\s+TABLE)\b/i, "DDL destrutivo exige autorização explícita."],
    [/(^|[;&|(\s])(npm\s+publish|lftp|ftp)(\s|$)/, "publicação ou FTP manual não é permitido por este ambiente."],
    [/\bgh\s+api\b.*(-X|--method)\s*(DELETE|PUT|PATCH|POST)\b/i, "escrita via API do GitHub não é permitida; use gh pr create/edit."],
  ];
  for (const [pattern, reason] of fixed) if (pattern.test(segment)) return reason;

  // Merge local: sincronizar a main local (fast-forward) é rotina; merge com commit dentro da main exige autorização.
  if (/\bgit\s+merge(?![-\w])/.test(segment) && PROTECTED_BRANCHES.has(currentBranch(ctx))
    && !/--ff-only\b|--abort\b/.test(segment) && !authorized(ctx, "merge-local-main")) {
    return "git merge com commit dentro da main exige autorização do responsável (op merge-local-main); para sincronizar use --ff-only.";
  }

  if (/\bgh\s+pr\s+merge\b/.test(segment)) {
    if (/(^|\s)--admin\b/.test(segment)) return "--admin ignora as regras de proteção do GitHub e não é permitido.";
    const number = segment.split(/\bgh\s+pr\s+merge\b/)[1].split(/\s+/).find((token) => /^#?\d+$/.test(token))?.replace("#", "");
    if (!number) return "informe o número do PR (gh pr merge <número>).";
    const problem = routineMergeProblem(number, ctx);
    if (!problem) return "";
    if (!problem.secret && authorized(ctx, "merge", "prs", number)) return "";
    return `merge do PR ${number} não é rotineiro: ${problem.reason}. ${problem.secret ? "Remova o arquivo do PR." : "Resolva o impedimento ou peça ao responsável a autorização (op merge)."}`;
  }

  if (/\bgit\s+push\b/.test(segment)) {
    const toMain = /(^|[\s"'])(HEAD:)?(refs\/heads\/)?(main|master)([\s"']|$|:)/.test(segment);
    const positional = segment.split(/\bgit\s+push\b/)[1].split(/\s+/).filter((token) => token && !token.startsWith("-"));
    const bareOnProtected = positional.length <= 1 && PROTECTED_BRANCHES.has(currentBranch(ctx));
    if ((toMain || bareOnProtected) && !authorized(ctx, "push-main")) {
      return "push direto para a main exige autorização do responsável (op push-main); abra um PR e use gh pr merge.";
    }
  }
  if (/\bsupabase\s+(db\s+push|migration\s+(repair|up))\b/.test(segment) && !/--dry-run/.test(segment) && !authorized(ctx, "db-push")) {
    return "operação de banco Supabase exige autorização do responsável (op db-push).";
  }
  const fn = segment.match(/\bsupabase\s+functions\s+(deploy|delete)\s+([\w-]+)/);
  if (fn && !authorized(ctx, "functions-" + fn[1], "functions", fn[2])) {
    return `supabase functions ${fn[1]} ${fn[2]} exige autorização do responsável (op functions-${fn[1]}).`;
  }
  return "";
}

/** Retorna { decision: "allow" | "deny", reason? } */
export function evaluate(input, ctx) {
  const tool = String(input.tool_name ?? "");
  const args = input.tool_input ?? {};
  const deny = (reason) => ({ decision: "deny", reason });
  const projectDir = ctx.projectDir;

  // Proteção do cofre de autorizações e dos arquivos do próprio guard: o agente não se autoriza nem se reconfigura.
  const touched = [args.file_path, args.path, args.pattern, withoutText(args.command), args.notebook_path].filter(Boolean).map(norm).join("\n");
  if (touched.includes(".union-world") || /\bnode(\.exe)?\s+\S*authorize\.mjs/.test(touched)) {
    return deny("autorizações são concedidas apenas pelo responsável, no terminal dele (node .claude/hooks/authorize.mjs).");
  }
  if (["Edit", "Write", "NotebookEdit"].includes(tool)) {
    const file = norm(path.resolve(projectDir, String(args.file_path ?? args.notebook_path ?? "")));
    const hooksDir = norm(path.resolve(projectDir, ".claude/hooks")) + "/";
    const settings = norm(path.resolve(projectDir, ".claude/settings")); // settings.json e settings.local.json
    if (file.startsWith(hooksDir) || file.startsWith(settings)) {
      return deny("hooks e settings do ambiente só mudam por PR de configuração, não durante uma tarefa.");
    }
    if (/(^|\/)(\.env(\.[^/]*)?|credentials\.json|[^/]*\.pem|id_rsa[^/]*)$/i.test(file) && !/\.example$/i.test(file)) {
      return deny(`escrita em arquivo que parece conter segredo (${args.file_path}).`);
    }
  }

  if (tool === "Bash" || tool === "PowerShell") {
    const full = withoutText(args.command);
    // As regras olham só o que é executado: o conteúdo de strings entre aspas não conta.
    const command = full.replace(QUOTED, '""');

    // Limpeza permitida: só alvos gerados; qualquer outra remoção recursiva continua bloqueada.
    for (const segment of segments(full)) {
      const verdict = cleanupVerdict(segment, ctx);
      if (verdict && verdict !== "ok") return deny(`limpeza recusada: ${verdict}`);
    }
    const hasRecursiveRemoval = /(^|[;&|(\s])rm\s+-[a-zA-Z]*r|Remove-Item\b.*-Recurse|(^|[;&|(\s])rmdir\s+\/s|\bdel\s+\/s/i.test(command);
    const onlyCleanups = segments(full).every((s) => cleanupVerdict(s, ctx) === "ok" || !/(^|\s)(rm|Remove-Item)\b/i.test(s));
    if (hasRecursiveRemoval && !onlyCleanups) return deny("remoção recursiva fora dos diretórios gerados permitidos.");

    // Cada operação de um comando composto é analisada isoladamente (a consulta posterior à main
    // em "git push origin feat/x; gh run list --branch main" não contamina o push).
    for (const segment of segments(command)) {
      const verdict = segmentVerdict(segment, ctx);
      if (verdict) return deny(verdict);
    }
  }

  if (/^mcp__supabase__(execute_sql|apply_migration)$/.test(tool)) {
    const sql = String(args.query ?? args.sql ?? "");
    if (/\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE)\b/i.test(sql)) {
      return deny("DDL destrutivo (DROP de tabela/schema/banco ou TRUNCATE) via Supabase MCP exige autorização explícita.");
    }
    if (tool === "mcp__supabase__apply_migration" && !authorized(ctx, "db-push")) {
      return deny("apply_migration grava outra versão e recria a divergência; use o CLI com autorização (op db-push).");
    }
  }
  if (tool === "mcp__supabase__deploy_edge_function") {
    const name = String(args.name ?? args.slug ?? "");
    if (!authorized(ctx, "functions-deploy", "functions", name)) return deny(`deploy da função ${name} exige autorização do responsável.`);
  }
  return { decision: "allow" };
}
