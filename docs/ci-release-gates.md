# Validação antes de publicar CRM e site

## Por que o deploy falhava repetidamente

A `main` recebia alterações diretamente. O workflow de produção já interrompia o
FTPS se um teste ou build falhasse; portanto o erro era descoberto **depois
do commit na main**, não antes da integração. Além disso, os workflows de PR e
deploy executavam conjuntos de testes diferentes (por exemplo, o PR não
executava finance). Alguns testes antigos comparavam strings ou regexes
ultrapassadas após modificações legítimas da interface.

## Estado real da proteção da `main` (verificado em 18/12/2026)

Verificado com o GitHub CLI autenticado no repositório:

- `GET repos/{repo}/branches/main/protection` retorna **404 — Branch not protected**.
- `GET repos/{repo}/rulesets` retorna **lista vazia**.

Consequência: **não existe** check obrigatório, bloqueio de push direto nem exigência de pull request para a `main`. Não há proteção existente a preservar. As seções anteriores deste documento, que pressupunham proteção ativa, foram substituídas por esta.

## Fluxo vigente

Conforme `AGENTS.md`, a entrega padrão é direta na `main`, desde que o responsável autorize a alteração. A validação acontece em duas camadas:

1. **PR Build Check / Validate release** (`pr-build-check.yml`) roda em pull requests para `main`. Instala com `npm ci`, executa `npm run test:ci`, os testes do agente PBX, os testes Postgres descartáveis e os builds. **Não publica.** Não é obrigatório por nenhuma regra do GitHub.
2. **Deploy HostGator** (`deploy-hostgator.yml`) roda em cada push para `main`. Executa a mesma bateria de testes e os builds antes do FTPS. Se qualquer etapa falhar, **não ocorre publicação**. Só publica se o build mudou e se o commit ainda for o mais recente da `main`.

Verificar o resultado de cada publicação com `gh run list --branch main`. Um commit verde no PR não prova que o FTPS foi concluído.

## Proteção recomendada (não aplicada)

Proposta para decisão do responsável; **não foi aplicada**:

- Exigir o check **Validate release** (workflow `PR Build Check`) apenas para pull requests, sem exigi-lo para o deploy de produção.
- Bloquear force-push e exclusão da `main`.
- Não exigir pull request para a `main` enquanto a entrega direta for o fluxo adotado, para não contrariar o `AGENTS.md`.

Se o check ainda não aparecer na lista de checks exigíveis, executar primeiro um PR para que o GitHub o registre.

## Comandos de verificação local

```bash
npm ci
npm run test:ci
python3 -m unittest discover -s scripts/union-pbx-agent -p 'test_*.py'
npm run build
```

Ou `npm run verify:release` para todos os testes Node e ambos os builds.
O teste PBX fica separado por depender do Python 3.

## Regras para escrever e atualizar regressões

- Testar comportamento: entrada, transformação, saída e regras de acesso.
- Usar testes de domínio e funções puras quando possível. Não copiar grandes
  trechos de JSX e não associar a aprovação à redação exata de um texto.
- Testes de layout que são contratos explícitos podem conferir estrutura,
  mas devem ser pequenos e não exigir detalhes incidentais de código.
- Regex em testes deve ser validada com uma amostra que **deve passar** e
  outra que **deve falhar**. Sempre preferir `includes` para texto literal.
- Ao editar UI, revisar a regressão relacionada **na mesma alteração**.
  Nunca remover teste só para tornar o deploy verde sem confirmar a regra
  de negócio preservada.
- Usar `npm run test:quality` para impedir que os próprios checks de
  PR/deploy sejam removidos por engano.

## Limites

Este processo evita promover código sem validação, mas não substitui testes
reais de navegador, permissões por perfil, fluxos Supabase e inspeção do
ambiente publicado. O deploy da main ainda faz uma segunda validação antes
do FTPS. Em produção, executar smoke tests dos fluxos alterados.
