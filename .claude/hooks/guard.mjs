#!/usr/bin/env node
// PreToolUse (Bash|Edit|Write|mcp Supabase): bloqueia operações que exigem autorização explícita do responsável.
// Exit 2 = bloqueado; o motivo vai para o stderr e o Claude recebe a mensagem.
// Independente do diretório atual: não depende de caminhos relativos.
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const tool = String(input.tool_name ?? "");
const args = input.tool_input ?? {};

function deny(reason) {
  process.stderr.write(`Bloqueado pelo hook do Union World: ${reason}\nPeça autorização explícita ao responsável antes de repetir.\n`);
  process.exit(2);
}

// Bash e PowerShell: só a linha de comando. O corpo de heredocs (texto de documentação) é ignorado.
if (tool === "Bash" || tool === "PowerShell") {
  // Também ignora o texto de mensagens (-m/--message/--body): não é comando, é conteúdo.
  const command = String(args.command ?? "")
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1[ \t]*(?=\n|$)/g, "")
    .replace(/((?:^|\s)(?:-m|-am|--message|--body))(\s+|=)("[^"]*"|'[^']*')/g, "$1$2''");
  const rules = [
    [/(^|[;&|(\s])git\s+merge(?![-\w])/, "git merge exige autorização explícita."],
    [/\bgh\s+pr\s+merge\b/, "gh pr merge exige autorização explícita."],
    [/\bgit\s+push\b.*(\s--force(?![-\w])|\s-f\b|--force-with-lease)/, "push forçado não é permitido."],
    // Alvo main/master como refspec exato (origem:destino ou nome isolado), não como parte de outro nome.
    [/\bgit\s+push\b(?=.*(^|[\s"'])(HEAD:)?(refs\/heads\/)?(main|master)([\s"']|$|:))/, "push para main exige autorização explícita."],
    [/\bgit\s+push\b.*(\s--delete\b|\s:[^\s]+)/, "exclusão de branch remota exige autorização explícita (há 454 remotas; ver pendências)."],
    // --no-verify só tem efeito em comandos git (pula hooks). Restringe ao mesmo segmento do git.
    [/\bgit\b[^;&|\n]*--no-verify\b/, "--no-verify em comando git não é permitido."],
    [/\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-zA-Z]*f/, "reset --hard e clean -f podem apagar trabalho não commitado."],
    [/\bgit\s+checkout\s+--\s/, "checkout -- descarta alterações locais."],
    [/\bgh\s+repo\s+delete\b/, "exclusão de repositório não é permitida."],
    [/\bgh\s+api\b.*(-X|--method)\s*(DELETE|PUT|PATCH|POST)\b/i, "escrita via API do GitHub exige autorização explícita."],
    [/\bsupabase\s+(db\s+(reset|push)|migration\s+repair)\b/, "operação de banco Supabase exige autorização explícita."],
    [/\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE\s+TABLE)\b/i, "DDL destrutivo exige autorização explícita."],
    [/(^|[;&|(\s])rm\s+-[a-zA-Z]*r[a-zA-Z]*f|Remove-Item\b.*-Recurse/i, "remoção recursiva forçada exige confirmação explícita."],
    [/(^|[;&|(\s])(npm\s+publish|lftp|ftp)(\s|$)/, "publicação ou FTP manual não é permitido por este ambiente."],
  ];
  for (const [pattern, reason] of rules) {
    if (pattern.test(command)) deny(reason);
  }
}

// Supabase MCP (leitura e escrita com aprovação): bloqueia só o que é destrutivo.
if (/^mcp__supabase__(execute_sql|apply_migration)$/.test(tool)) {
  const sql = String(args.query ?? args.sql ?? "");
  if (/\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE)\b/i.test(sql)) {
    deny("DDL destrutivo (DROP de tabela/schema/banco ou TRUNCATE) via Supabase MCP exige autorização explícita.");
  }
}

// Edit/Write: não escrever em arquivos que parecem conter segredo.
if (tool === "Edit" || tool === "Write") {
  const path = String(args.file_path ?? "");
  const looksSecret = /(^|[\\/])(\.env(\.[^\\/]*)?|credentials\.json|[^\\/]*\.pem|id_rsa[^\\/]*)$/i.test(path);
  if (looksSecret && !/\.example$/i.test(path)) {
    deny(`escrita em arquivo que parece conter segredo (${path}).`);
  }
}

process.exit(0);
