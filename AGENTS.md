# Repository instructions — Union World / Artvideo

## Target branch and delivery
- **Default delivery branch: `main`.** The project owner explicitly requires production-facing changes to land in `main`; a change committed only to another branch or left in an open PR is **not delivered**.
- Unless the user explicitly requests a separate branch or PR, edit the current `main` directly, use the latest remote `main` as the starting point, and verify the resulting commit is reachable from `main`.
- Do not create feature branches merely as a default workflow. If tooling forces a temporary branch or PR, clearly identify that limitation and integrate its changes into `main` before reporting completion, provided the change is safe to integrate.
- Never force-push or reset `main` to an older branch. When importing pending work, reconcile against the latest `main`, preserve newer UI behavior, and resolve conflicts explicitly; do not overwrite the current UI with an old branch snapshot.

## Production pipeline
- `.github/workflows/deploy-hostgator.yml` is triggered by pushes to `main`; the PR workflow does **not** publish the CRM or site.
- The production workflow first executes the CI tests, then builds the site and CRM, then publishes over FTPS only if the build is current. A green commit in GitHub alone does not establish that FTPS deployment succeeded.
- Before reporting a task as published, verify the relevant deployment run completed successfully. If GitHub Actions or FTPS status cannot be inspected, explicitly state **committed to main; publication not verified**.
- After changing a UI component, update its regression tests at the same time, and run or check the applicable tests/build whenever tools permit. Never weaken a regression just to satisfy CI while breaking the user's requested behavior.
- Database migrations, Storage policies, and Supabase Edge Functions often require separate application/deployment. Commit required migration files to `main` and coordinate database/Edge Function deployment before relying on new APIs. Never treat a GitHub commit as proof that Supabase code was deployed.

## Fast, reliable validation for coding agents
- Investigate the **first real error** in GitHub Actions logs. A failure shown at `test.mjs:1:1` may be a syntax/regex parse error, not an application failure. Do not rewrite working production code based on that summary alone.
- Before committing, run `npm run test:quality` (the quality suite parses all `*.test.mjs` files), plus the focused tests covering modified components. When a TypeScript/TSX component changes, run the corresponding build or TypeScript/TSX parser check before claiming it compiles.
- For UI or behavior changes, check existing regression contracts **before editing**, and add or update regression tests to validate the intended behavior. Do not blindly replace an assertion or disable tests just to make CI green.
- In JavaScript regex literals, escape metacharacters only once: `/columns\.map\(column => \{/` matches the literal JSX code. Avoid duplicate/malformed regex assertions.
- Group related changes, tests, and configuration into **one validated commit where possible**, instead of generating a production workflow run for every individual file. Re-read the latest `main` before changing files to avoid overwriting another agent's work.
- Never weaken the CI or deploy gates to ship faster. Short preflight checks catch failures early; full regression and both builds must still succeed before production publishing.
- If local execution is unavailable, inspect the exact remote CI error and state clearly what was verified and what remains unverified.

## Product and tenancy invariants
- Keep strict organization-level isolation for products, orders, customers, inventory, finance, and connected services.
- Preserve the latest agreed UI choices in `main` when incorporating work from a stale PR/branch.
- Avoid changing unrelated business workflows, permissions, billing data, or production user data while integrating a UI change.

## Final report
- Include the `main` commit SHA/URL and distinguish **code committed**, **tests**, **Supabase deployment**, and **HostGator publication**.
- Identify pending or conflicted changes that are still outside `main`. Do not claim those are live.

## Git worktrees
- Pasta principal `C:\Users\Usuario\artvideosite`: destino é a `main` atualizada (só fast-forward). Todo trabalho paralelo vive em worktree.
- Novos worktrees ficam **somente** em `C:\Users\Usuario\artvideosite-wt\<nome>`. Criar com `node scripts/dev/worktrees.mjs new <branch>` (branch nova parte da `origin/main`; rodar `npm ci` no worktree).
- Hook `SessionStart` (`.claude/settings.json`) roda `worktrees.mjs session` (audit + sync): somente leitura e atualização da ref `main` quando ela não está em uso; nunca falha a sessão e **nunca exclui**. `clean` é sempre manual: sem `--apply` não executa nenhuma operação; com `--apply` remove só worktree limpo, enviado, mesclado, sem lock, sem stash, sem arquivos locais ignorados relevantes (ex.: `local.properties`) e sem atividade nas últimas 6 h (`UW_ACTIVE_HOURS`). Em dúvida, preserva.
- **Nunca** `git worktree remove --force`, `rm -rf` de worktree, `prune` de pasta existente nem exclusão de branch para descartar trabalho. Alterações pendentes, commits não enviados, stash ou sessão ativa (lock) preservam o worktree. Worktrees antigos fora do padrão migram só quando ociosos (`git worktree move`).
