# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Read `AGENTS.md` first.** Its rules on delivery to `main`, the production pipeline, validation, tenancy and the final report are binding and are not repeated here. `docs/ci-release-gates.md` describes the gates that actually run. Verified on 18/12/2026: `main` has **no branch protection and no rulesets**, so nothing enforces PRs or required checks. Do not assume a protection exists; do not create one without the owner's authorization.

## Base de conhecimento (Obsidian)

Cofre permanente do projeto: `$UNION_WORLD_VAULT` (variável definida em `.claude/settings.local.json` de cada máquina; aponta para a pasta com `.obsidian`). Índice: `Union World.md`. Regras de manutenção: `00 Processo/Como manter o cofre.md`.

- **Antes de implementar:** ler `Union World.md` e apenas a nota do módulo afetado. Conferir `09 Pendências/Tarefas pendentes.md` e `10 Decisões/Decisões técnicas.md`.
- **Depois de implementar:** atualizar a nota do módulo, `11 Histórico/Histórico de desenvolvimento.md` e as pendências. Registrar decisões e regras de negócio novas.
- **Economia de contexto:** abrir só os arquivos necessários. Não carregar o cofre inteiro.
- **Sem duplicação:** usar `[[links]]` em vez de copiar texto entre notas.
- **Status explícito:** Implementado, Parcial, Planejado, Pendente ou Desativado. Plano em `docs/` não prova implementação.
- **Verificar antes de confiar:** conferir o código real antes de tratar uma nota como atual. Se a nota estiver errada, corrigi-la.
- **Idioma:** documentação em português brasileiro.
- **Segurança do cofre:** nunca gravar senhas, tokens, chaves, IDs de projeto, e-mails, telefones ou dados de clientes. Segredos só são descritos pelo local onde ficam.
- **Melhorias de código fora do escopo:** registrar em `09 Pendências/Débitos técnicos.md`; não implementar sem pedido.

## Ambiente, modelos e ferramentas

Configuração compartilhada em `.claude/`, `.claude-plugin/` e `.mcp.json`. Preferências pessoais ficam em `.claude/settings.local.json` (não versionado). Inventário completo: nota `08 Desenvolvimento/Ambiente Claude Code.md` do cofre.

- **Modelos por complexidade (plano Claude Pro):** **Sonnet é o padrão econômico**: a sessão principal (`"model": "sonnet"` em `.claude/settings.json`) e os subagentes `revisor-ui`, `auditor-rls-tenant` e `auditor-fiscal`. Busca de código e execução de testes vão para `explorador-codigo` e `runner-testes` (Haiku). **Opus fica para auditorias complexas**, quando o plano permitir: RLS de tabela de negócio com várias empresas, Storage, emissão ou cancelamento fiscal, ou mudança de fluxo de pagamento. Para isso, chamar o auditor com `model: "opus"` na ferramenta Agent, ou trocar a sessão com `/model opus`. Se o Opus não estiver disponível, a auditoria segue com Sonnet, e o relatório diz isso.
- **Skills por módulo** em `.claude/skills/`: cada uma aponta para a nota do cofre, para os arquivos reais e para os testes do módulo.
- - **Hooks** (`.claude/settings.json`, scripts em `.claude/hooks/`, testes em `guard.test.mjs`): `guard.mjs` (regras em `guard-lib.mjs`) libera build, testes, commit, push em branch de desenvolvimento, `git merge` fora da main, criação e edição de PR e **limpeza só de diretórios gerados** (`dist`, `dist-crm`, `dist-site`, `node_modules/.vite`, `coverage`, `test-results`, `playwright-report`, `.playwright-mcp`, `.claude/metrics`, sem arquivos rastreados). Bloqueia sempre push forçado, `reset --hard`, `clean -f`, exclusão de branch remota, `db reset`, DDL destrutivo, publicação/FTP e escrita em segredos. **Política permanente de autonomia (decisão do responsável, 18/12/2026):** branches, worktrees, add/commit/push em branch de desenvolvimento, PR (criar/editar), rebase, `git merge --ff-only` para sincronizar a `main` local e consultas/reexecução do GitHub Actions (qualquer branch) são livres. **`gh pr merge <número>` é automático** quando o hook confirma no GitHub: PR aberto, fora de rascunho, `MERGEABLE`, todos os checks aprovados, nenhum arquivo de segredo, sem `--admin` (a proteção de branch do GitHub continua valendo). Cada operação de um comando composto é analisada isoladamente. **Seguem exigindo autorização do responsável por tarefa** (criada só por ele: `! node .claude/hooks/authorize.mjs --help`): merge de PR que altera migrations, Edge Functions, hooks/settings ou workflows (dependem de ordem de publicação ou de revisão humana), push direto para `main`, `supabase db push`, deploy/exclusão de função. **Bloqueado sempre:** push forçado, `reset --hard`, `clean -f`, `stash clear`, exclusão de branch remota, `db reset`, DDL destrutivo, publicação/FTP, escrita em segredos, `--no-verify`. Falha de conexão com o GitHub: uma nova tentativa controlada; persistindo, preservar os commits locais e seguir em tarefas independentes. Não descartar stash sem conferir o conteúdo. O agente não lê, cria nem altera autorizações, nem edita hooks e settings durante uma tarefa (mudam só por PR de configuração). `check-edit.mjs` valida a sintaxe de `.js`/`.mjs` após cada edição.
- **Status line** (`statusline.mjs`): modelo, branch, alterações locais, contexto e **custo "API est."**. É uma estimativa a preço de lista da API. **Não é cobrança da assinatura Claude Pro.** Registra uma amostra por minuto em `.claude/metrics/` (não versionado).
- **MCP** (`.mcp.json`): `context7` (documentação técnica, remoto), `playwright` (testes funcionais headless, local) e `supabase` (remoto oficial com OAuth, restrito ao projeto pela variável `SUPABASE_PROJECT_REF` com **leitura e escrita** por decisão do responsável: o servidor não usa `read_only`, cada escrita pede aprovação por chamada e o `guard.mjs` bloqueia DDL destrutivo. Alterar produção continua exigindo autorização). A variável precisa existir no ambiente do processo que abre o Claude Code; quem inicia pelo VS Code pode defini-la no bloco `env` das configurações do usuário. Mudar a URL do servidor exige um novo login no `/mcp`, porque o token fica associado à URL. Servidores de projeto exigem aprovação no `/mcp`.
- **TypeScript LSP:** plugin `union-world-tools`, declarado pelo marketplace do projeto (`.claude-plugin/marketplace.json`) em `.claude/settings.json`. Carrega sem `--plugin-dir`, após a confirmação de confiança da pasta. Requer `typescript-language-server` instalado globalmente (`npm i -g typescript-language-server`). O TypeScript vem da devDependency `typescript` do projeto.
- **Não instalado de propósito:** Serena (sobrepõe o LSP e o Grep) e qualquer API paga.

Regras de custo: subagente para buscas amplas e testes; não carregar o cofre inteiro; não repetir comandos de teste sem mudança no código.

## Execução em tarefas longas

- **Commit e push** na branch de desenvolvimento a cada melhoria funcional concluída; configuração do ambiente e funcionalidades do CRM ficam em branches e PRs separados. Nunca enviar credenciais, arquivos privados, artefatos gerados nem trabalho incompleto para a `main`.
- **Falhas:** não repetir um comando que falhou sem causa identificada ou correção; no máximo duas tentativas automáticas. Persistindo, registrar o bloqueio, preservar o trabalho e seguir nas tarefas independentes.
- **Build local:** não rodar build completo a cada edição; testes direcionados no desenvolvimento, build e suíte completa em marcos e antes do merge. A validação em Linux é a do GitHub Actions (PR). Nunca ajustar o `vite.config.ts` só para esconder erro. Gerar sempre pelos scripts (`npm run build:crm`), nunca `vite build` solto, que cria `dist/`. **No Windows, `vite:html-inline-proxy ... No matching HTML proxy module` ocorreu em todas as execuções em que `dist-crm/` (ou `dist-site/`) já existia de um build anterior e nunca com o diretório limpo; limpar antes: `rm -rf dist-crm && npm run build:crm` (o guard permite).** Causa raiz no Vite não investigada; o CI em Linux parte de checkout limpo.
- **Testes:** não repetir teste aprovado sem mudança nos arquivos; validação ampla em componente compartilhado, segurança, permissões, RLS, banco ou arquitetura. Nunca enfraquecer teste para passar.
- **Contexto:** pesquisa direcionada, só as notas relevantes do cofre, sem remapear o que já está documentado, saídas longas resumidas, paginação e otimizações preservadas. Agentes especializados só com benefício real.
- **Continuidade:** registrar no cofre, a cada etapa, commits, testes, pendências e próximas ações.

## Padrões de desenvolvimento

- Reutilizar os componentes compartilhados do CRM (`src/shared/ui/admin`, `src/shared/ui/primitives`) e preservar a identidade visual. Não criar variante local de algo que já existe.
- Verificar responsividade, tema claro e escuro, permissões, isolamento multiempresa, performance e integrações.
- Pedido de implementação é para **executar**, não só planejar.
- Entrega final: um checklist consolidado com alterações, commits, testes, build, PR, merge na `main`, deploy de produção, migrations do Supabase, funções e triggers, Edge Functions, RLS e permissões, testes funcionais e pendências.
- Nunca informar que uma etapa foi concluída sem verificar o resultado.
- Merge rotineiro de PR validado segue a política permanente do item Hooks. Antes de publicar migration/função, operar em produção (banco, dados de clientes) ou alterar a `main` fora de PR, pedir autorização. Operações destrutivas exigem autorização explícita.

## What this is

One Vite + React 18 + TypeScript codebase (originally a Figma Make export) that produces two separate deployments:

- **Public site** "Eletrônica ArtVideo" (`eletronicaartvideo.com.br`): `--mode site` → `dist-site`
- **CRM** "Union World" (`unionworld.com.br`, multi-tenant SaaS, plus the driver portal on `motorista.unionworld.com.br`): `--mode crm` → `dist-crm`

`vite.config.ts` injects `__APP_TARGET__` (`"site" | "crm" | "combined"`) and `__PUBLIC_SITE_URL__`, rewrites `<title>`/meta/favicons per target, writes target-specific `robots.txt`/`sitemap.xml`, and stamps `union-build-sha` into `index.html`. `src/app/App.tsx` routes on `APP_TARGET` and hostname; nearly every page is `lazy()`-loaded so the public site's code does not enter the CRM's initial bundle (and vice versa). Plain `npm run dev` serves the `combined` target.

Backend is **Supabase** (`src/lib/supabase.ts`, Postgres + RLS, Storage, Realtime, ~60 Edge Functions in `supabase/functions/`, 1000+ migrations in `supabase/migrations/`). UI copy, docs and test names are in **Portuguese (pt-BR)**.

## Commands

```bash
npm ci                       # install (CI uses the lockfile)
npm run dev                  # combined target; dev:site / dev:crm for one target
npm run build                # build:site && build:crm (both must pass before deploy)
npm run test:quality         # fast preflight: parses every *.test.mjs (catches broken regex/syntax) + CI-gate contracts
npm run test:ci              # full Node suite run by PR check and deploy
npm run verify:release       # test:ci + both builds
python3 -m unittest discover -s scripts/union-pbx-agent -p 'test_*.py'   # PBX agent tests (CI runs as root)
```

Run a single test file: `node --test path/to/file.test.mjs` (from repo root — tests read sources by repo-relative paths).

There is no linter, no `tsc` script and no Vitest/Jest. TypeScript correctness is only checked by the Vite builds (esbuild, no type-check), so use `npm run build:crm` / `build:site` to verify TSX compiles.

**Test registration gotcha:** `test:ci` does not glob all tests. `test:regressions`, `test:performance` and the other `package.json` scripts list files explicitly (some use per-folder globs like `src/features/products/domain/*.test.mjs`). A new `*.test.mjs` outside a globbed folder runs in CI only if you add it to the appropriate script. `scripts/quality/release-gate.test.mjs` asserts the shape of the `package.json` scripts and both workflow YAMLs, so changing CI scripts/workflows requires updating that test too.

## Tests: how they work

Tests are `node:test` `.mjs` files living next to the code (mostly in `features/*/domain/`). Two styles:

1. **Domain tests**: import a pure `.mjs` module, or compile a `.ts` module with `transformWithEsbuild` from `vite` and import it via a `data:` URL.
2. **Source-contract regressions** (`*-regression.test.mjs`): `readFileSync` a `.tsx` file and assert with `includes`/regex that a UI contract holds (e.g. a section only renders when `!pendingEquipment`). Refactoring a component frequently breaks these. Update them in the same change to keep the *intended behavior* asserted. Per `docs/ci-release-gates.md`: prefer `includes` over regex for literal text, keep contracts small, and never delete a test just to go green.

## Source layout

`src/` uses a feature-sliced, layered structure:

- `src/app/`: `App.tsx` (top-level routes for site/CRM/public mobile pages), `Admin.tsx` (CRM shell), providers (`AppQueryProvider`), `AppRuntimeBoundary` (chunk-load recovery).
- `src/features/<feature>/` with `domain/` (pure rules + tests), `application/` (hooks, orchestration), `infrastructure/` (`*.repository.ts` / `*.gateway.ts` Supabase access), `presentation/` (React components). CRM navigation/routes live in `features/admin-shell/` (`admin-routes.ts`, `navigation-config.ts`).
- `src/shared/`: cross-feature UI (`shared/ui/admin/*` is the CRM design kit: dialogs via `AdminDialogManager`, feedback, skeletons, progressive tables, search) and shared application helpers (uploads, downloads).
- `src/infrastructure/query/`: TanStack Query client, query keys, Realtime → cache invalidation (`QueryRealtimeSync`, `realtime-invalidation.ts`), foreground polling, local performance instrumentation.
- `src/lib/`: Supabase client, `auth.tsx` (`AuthProvider`/`useAuth`, permissions), `active-organization.ts` (the active tenant is stored per user in `localStorage`; repositories scope queries by `organization_id`), generated `database.types.ts`.
- Path alias `@/` → `src/`; imports `figma:asset/<file>` resolve to `src/assets/`.

Outside `src/`:

- `supabase/functions/`: Deno Edge Functions (`_shared/` holds common code; fiscal tests run via `npm run test:fiscal`). These and migrations deploy separately from HostGator, not via the GitHub deploy workflow.
- `services/`: standalone services (WhatsApp webhook queue, WuzAPI bridge).
- `tools/`: print agent, printer configurator, backup, history import (each has its own build workflow).
- `scripts/`: quality gates, PBX agent (Python), fiscal/print-center/performance scripts.
- `docs/`: feature design notes and audits (pt-BR). Check for a relevant doc before changing PBX, WhatsApp inbox, SAC Digital, fiscal/NFS-e, print center or store checkout.

## Deployment

Pushing to `main` triggers `.github/workflows/deploy-hostgator.yml`: debounce gate (only the latest `main` commit proceeds), `test:ci` + PBX tests, both builds, content fingerprinting, then FTPS publish of each target only if its build changed. PRs run `pr-build-check.yml` ("Validate release"), which validates without publishing.
