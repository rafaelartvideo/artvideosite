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
- **Permissões e autonomia** (decisão do responsável, 18/12/2026): **não há hook de autorização nem aprovação manual por tarefa.** O controle é só o das permissões nativas do Claude Code em `.claude/settings.json` (`permissions.allow`/`deny`). Liberado: edição de arquivos, branches, commit, push em branch de desenvolvimento, PR (criar, atualizar e `gh pr merge` quando validado), `supabase db push` de migrations não destrutivas, `supabase functions deploy`, testes, builds, GitHub Actions e limpeza de temporários (`dist*`, `coverage`, `.tmp-*`). **Negado sempre:** push forçado, `reset --hard`, `clean`, `stash clear/drop`, exclusão de branch remota, `--no-verify`, `supabase db reset`, exclusão de função/projeto/segredo, `--admin` em merge e leitura/escrita de `.env`/chaves. Regras de processo (não do ambiente): migration só não destrutiva e antes da função e do site (banco → função → site); sem DDL destrutivo nem apagar dados de produção sem pedido explícito; nunca expor credenciais; nunca mesclar PR com checks falhando. Falha de conexão com o GitHub: uma nova tentativa; persistindo, preservar commits locais e seguir em tarefas independentes. Não descartar stash sem conferir o conteúdo. Hooks que restam: `check-edit.mjs` (sintaxe de `.js`/`.mjs` após edição) e `statusline.mjs`.
- **Status line** (`statusline.mjs`): modelo, branch, alterações locais, contexto e **custo "API est."**. É uma estimativa a preço de lista da API. **Não é cobrança da assinatura Claude Pro.** Registra uma amostra por minuto em `.claude/metrics/` (não versionado).
- **MCP** (`.mcp.json`): `context7` (documentação técnica, remoto), `playwright` (testes funcionais headless, local) e `supabase` (remoto oficial com OAuth, restrito ao projeto pela variável `SUPABASE_PROJECT_REF` com **leitura e escrita** por decisão do responsável: o servidor não usa `read_only`, cada escrita pede aprovação por chamada pelas permissões nativas; DDL destrutivo e apagar dados de produção seguem proibidos sem pedido explícito). A variável precisa existir no ambiente do processo que abre o Claude Code; quem inicia pelo VS Code pode defini-la no bloco `env` das configurações do usuário. Mudar a URL do servidor exige um novo login no `/mcp`, porque o token fica associado à URL. Servidores de projeto exigem aprovação no `/mcp`.
- **TypeScript LSP:** plugin `union-world-tools`, declarado pelo marketplace do projeto (`.claude-plugin/marketplace.json`) em `.claude/settings.json`. Carrega sem `--plugin-dir`, após a confirmação de confiança da pasta. Requer `typescript-language-server` instalado globalmente (`npm i -g typescript-language-server`). O TypeScript vem da devDependency `typescript` do projeto.
- **Não instalado de propósito:** Serena (sobrepõe o LSP e o Grep) e qualquer API paga.

Regras de custo: subagente para buscas amplas e testes; não carregar o cofre inteiro; não repetir comandos de teste sem mudança no código.

## Skills de design, animação e qualidade (roteamento)

Skills de terceiros ficam no escopo de usuário (`~/.claude/skills/`, `~/.claude/plugins/`), não no repositório. Inventário, fontes, commits e como reinstalar: nota `08 Desenvolvimento/Skills e plugins de design e qualidade.md` do cofre.

**Prevalência:** este arquivo, o cofre, `crm-interface` e as skills de módulo vencem qualquer skill genérica. Skill de terceiros não impõe visual, biblioteca nem arquitetura nova, e não justifica instalar dependência no frontend. Carregar só 1 ou 2 skills por tarefa, nunca todas.

| Natureza do pedido | Usar |
|---|---|
| Tela ou componente do CRM | `crm-interface` (sempre) + `interface-design` para hierarquia, tokens e estados |
| Revisão de UI, acessibilidade, UX | `web-design-guidelines`; consulta de estilo, cor, tipografia e gráfico: `python -I ~/.claude/skills/ui-ux-pro-max/scripts/search.py "<consulta>" --domain ux\|style\|color\|typography\|chart` |
| Site público e loja ArtVideo, layout novo | `frontend-design` + `loja-artvideo`; `/design-taste-frontend` e `/impeccable` só quando o responsável pedir (manuais) |
| Animação | **CRM: animação funcional e tokenizada é permitida** (decisão de 21/12/2026, que revogou "sem animação por padrão" de 17/12; ver `Design System do Union World` e `Decisões técnicas`). Usar os utilitários `motion-*` e tokens de `src/styles/design-tokens.css`, CSS primeiro. Antes de propor: `find-animation-opportunities`. Enxugar: `remove-animations`. Revisar: `review-animations`, `interrupt-ui`, `animation-performance`. Lib `motion` só quando CSS não bastar (`animate` + `motion-framer`). GSAP, Three.js, R3F e Lottie só por pedido explícito (não estão nas dependências) |
| Layout que pula, dados extremos | `fix-layout-shift`, `break-ui` |
| Bug, erro, teste falhando | `systematic-debugging` (causa raiz antes da correção); `test-driven-development` só para regra de domínio; `receiving-code-review` ao tratar comentários de revisão |
| Antes de declarar concluído | `verification-before-completion` |
| Performance React | `vercel-react-best-practices` (ignorar regras exclusivas de Next.js/RSC: o projeto é Vite SPA) |
| Banco, RLS, migration | `supabase-banco` (projeto) primeiro, depois `supabase-postgres-best-practices`; `supabase` só para dúvida de plataforma |
| Segurança | plugin `security-guidance` (automático) e `/security-review` |
| Navegador | `playwright` (testes funcionais), `chrome-devtools` (trace de performance, console, rede), `figma` (exige login em `/mcp`); GitHub pelo `gh`, sem MCP próprio |

## Design System do CRM

Nota completa no cofre: `05 Interface/Design System do Union World.md`. **Uma única biblioteca**: tokens + primitivos (`src/shared/ui/primitives`) + kit (`src/shared/ui/admin`). Tela nova usa o que existe; variante nova entra no componente compartilhado, não na tela.

- **Tokens:** `src/styles/design-tokens.css` (motion `--motion-duration-*`/`--motion-ease-*`, camadas `--z-*`, elevação, alturas, raios) e `theme.css`/`index.css` (cores). Utilitários `motion-interactive|press|state|nav|rotate`. Proibido `transition-all` e `duration-NNN` fixo em componente compartilhado. `prefers-reduced-motion` já é tratado pelos tokens.
- **Navegação:** menu lateral e abas usam **um** `SlidingIndicator` (`src/shared/ui/motion/sliding-indicator.tsx`); o item ativo leva `data-indicator-active="true"`. Abas novas: `AdminSubsectionTabs` ou `AdminSubnav`. A navegação nunca espera a animação.
- **Botão:** `AdminButton`; `onClick` que devolve Promise já bloqueia clique duplo e mostra carregamento; `feedback` mostra "Salvo" só depois da Promise resolver (usar apenas se o handler rejeita em caso de falha). Largura estável entre estados.
- **Toggle:** `Switch`/`FToggle` (com `loading`); checkbox só para seleção. Não trocar um pelo outro.
- **Modal:** `AdminDialog`/`DialogContent` (classe `admin-dialog-motion`, fade curto 140/100 ms). Overlays são `forwardRef`.
- **Feedback:** `notifyAdmin`/`ConfirmDialog`/`EmptyState`; inline quando basta, toast para resultado distante, confirmação só para ação irreversível.
- **Direção visual sóbria (22/12/2026):** CRM profissional, não interface gamer. Sem neon, brilho, sombra colorida, sombra interna branca, gradiente decorativo, elevação no hover nem animação sem função. Botão: só a sombra neutra `--uw-btn-shadow`; hover/foco mudam cor e borda; foco visível obrigatório. Menu lateral com o fundo e o indicador originais. A barra separadora do `OrderConclusionButton` faz parte do botão. Travado em `design-system-contract.test.mjs`.
- **Catálogo (só dev):** `npm run dev:crm` → `/design-system` e `/design-system/shell`; não entra no build de produção.
- **Contrato:** `scripts/quality/design-system-contract.test.mjs` (roda em `test:quality`). Alterar tokens, indicador ou estados de botão exige atualizar esse teste no mesmo commit.

## Acompanhamento do GitHub Actions (economia de tempo e tokens)

Regras completas em `AGENTS.md` (seção "Monitoring GitHub Actions"). Resumo obrigatório:

- **Esperar em segundo plano, não consultar em laço.** Depois do push, uma única espera em segundo plano (`run_in_background`, `gh pr checks --watch`, `gh run watch --exit-status`, `gh event listen`), trabalhando em tarefas independentes. Nada de `gh run list/view` repetido nem `sleep` em primeiro plano.
- **Logs só na falha**, e só o passo que falhou (`gh run view <id> --log-failed` filtrado pelo primeiro erro real). Sucesso se confirma pela conclusão do job.
- **Não repetir localmente o que o CI já validou no mesmo commit** (testes, builds). Localmente só o barato e direcionado antes do push.
- **Caches mantidos:** npm, pub/Flutter, Gradle e SDK do Android. Alterar chave só ao mudar a versão da ferramenta.
- **Segurança e qualidade intactas:** assinatura, pacote, certificado, versionCode, SHA-256, compatibilidade de atualização e RLS continuam obrigatórios. O que o PR não executa (APK assinado) é confirmado na `main` antes de dizer que publicou.
- Depois do merge, confirmar na `main` o deploy, o APK e a release publicada (download, checksum, `latest.json`).

## Execução em tarefas longas

- **Commit e push** na branch de desenvolvimento a cada melhoria funcional concluída; configuração do ambiente e funcionalidades do CRM ficam em branches e PRs separados. Nunca enviar credenciais, arquivos privados, artefatos gerados nem trabalho incompleto para a `main`.
- **Falhas:** não repetir um comando que falhou sem causa identificada ou correção; no máximo duas tentativas automáticas. Persistindo, registrar o bloqueio, preservar o trabalho e seguir nas tarefas independentes.
- **Build local:** não rodar build completo a cada edição; testes direcionados no desenvolvimento, build e suíte completa em marcos e antes do merge. A validação em Linux é a do GitHub Actions (PR). Nunca ajustar o `vite.config.ts` só para esconder erro. Gerar sempre pelos scripts (`npm run build:crm`), nunca `vite build` solto, que cria `dist/`. **No Windows, `vite:html-inline-proxy ... No matching HTML proxy module` ocorreu em todas as execuções em que `dist-crm/` (ou `dist-site/`) já existia de um build anterior e nunca com o diretório limpo; limpar antes: `rm -rf dist-crm && npm run build:crm` (permitido nas permissões).** Causa raiz no Vite não investigada; o CI em Linux parte de checkout limpo.
- **Testes:** não repetir teste aprovado sem mudança nos arquivos; validação ampla em componente compartilhado, segurança, permissões, RLS, banco ou arquitetura. Nunca enfraquecer teste para passar.
- **Contexto:** pesquisa direcionada, só as notas relevantes do cofre, sem remapear o que já está documentado, saídas longas resumidas, paginação e otimizações preservadas. Agentes especializados só com benefício real.
- **Continuidade:** registrar no cofre, a cada etapa, commits, testes, pendências e próximas ações.

## Padrões de desenvolvimento

- Reutilizar os componentes compartilhados do CRM (`src/shared/ui/admin`, `src/shared/ui/primitives`) e preservar a identidade visual. Não criar variante local de algo que já existe.
- Verificar responsividade, tema claro e escuro, permissões, isolamento multiempresa, performance e integrações.
- Pedido de implementação é para **executar**, não só planejar.
- Entrega final: um checklist consolidado com alterações, commits, testes, build, PR, merge na `main`, deploy de produção, migrations do Supabase, funções e triggers, Edge Functions, RLS e permissões, testes funcionais e pendências.
- Nunca informar que uma etapa foi concluída sem verificar o resultado.
- Fluxo padrão, sem pedir autorização rotineira: implementar → testes direcionados → commit/push → Actions → merge na `main` → publicar migration (não destrutiva) e função → confirmar deploy e produção → Obsidian. Pedir ao responsável só diante de impedimento real (ex.: backup inexistente antes de adotar baseline) ou de operação destrutiva/perda de dados.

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

## Git worktrees (política de 22/12/2026)

Regras completas em `AGENTS.md`, seção "Git worktrees". Resumo: pasta principal na `main`; worktrees novos só em `C:\Users\Usuario\artvideosite-wt\`; gerenciar por `node scripts/dev/worktrees.mjs audit|new|sync|session|clean` (o hook SessionStart roda só `session`; exclusão nunca é automática); remoção só de worktree limpo, enviado e mesclado, **sem `--force`**; não mover nem apagar worktree com sessão ativa. Cofre: `08 Desenvolvimento/Política de worktrees.md`.
