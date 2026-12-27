# Uni: ativação controlada na Artvideo

Cada passo abaixo pede uma autorização própria. Contexto em [uni-agent-platform.md](uni-agent-platform.md). Comandos em PowerShell.

## Preparar o terminal

```powershell
cd C:\Users\Usuario\artvideosite          # pasta vinculada ao Supabase; a CLI fica aqui
$wt  = "C:\Users\Usuario\artvideosite-wt\uni-agent-catalog"
$ref = [regex]::Match((Get-Content utils\supabase\info.tsx -Raw), 'projectId\s*=\s*"([^"]+)"').Groups[1].Value
git -C $wt status -sb                     # deve estar em feat/uni-agent-catalog, sem alterações
```

`--workdir $wt` é obrigatório onde aparece: sem ele a CLI usa os arquivos da pasta principal. Não usar `supabase db push` (o histórico diverge) nem `--prune` na publicação de função.

## Passo 1: conferência (somente leitura)

```powershell
npx --no-install supabase db query --remote=$ref --read-only --file "$wt\supabase\scripts\uni\00_preflight.sql"
```

Esperado: `objetos_uni=0`, `permissoes_uni=0`, `modulo_uni=ausente`, `artvideo=1`, `gatilho_gestor=1`, `gatilho_permissoes=O`, `pg_cron=1`.

## Passo 2: aplicar as duas migrations

```powershell
npx --no-install supabase db query --remote=$ref --file "$wt\supabase\migrations\20261227230000_uni_agent_foundation.sql"
npx --no-install supabase db query --remote=$ref --file "$wt\supabase\migrations\20261227230100_uni_conversations_knowledge.sql"
npx --no-install supabase migration repair --status applied 20261227230000 20261227230100 --remote=$ref --workdir $wt
npx --no-install supabase migration list --remote=$ref --workdir $wt
```

A CLI exige `--yes` para escrever em produção; usar somente com autorização. Nenhum cargo recebe `uni.*`: a primeira migration desliga o gatilho de novas permissões só para o insert e aborta se algum cargo as receber.

Cada arquivo é uma transação. Se o segundo falhar, o primeiro permanece: não registrar o histórico, parar e analisar. Na lista, as duas versões aparecem nos dois lados; continuam sobrando `20261223224133` e `20261223224205` (só no banco) e `20261224120000` e `20261224130000` (só nos arquivos), que já divergiam antes. A CLI pode pedir confirmação ou a senha do banco.

Desfazer: não há o que apagar. Os objetos são novos e ficam sem uso com o módulo inativo.

## Passo 3: publicar a função

```powershell
npx --no-install supabase functions list --remote=$ref      # union-ai-text deve estar na versão 29; se não, alguém publicou depois: parar
npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir $wt
$url = "https://$ref.supabase.co/functions/v1/union-ai-text"
curl.exe -s -o NUL -w "%{http_code}`n" -X OPTIONS $url      # 200
curl.exe -s -o NUL -w "%{http_code}`n" -X POST $url         # 401
```

Em seguida, no CRM publicado, gerar um texto com a Union IA numa OS de teste: a mesma função atende as duas.

Desfazer (volta à versão anterior da `main`):

```powershell
$old = "$env:TEMP\uni-rollback"; New-Item -ItemType Directory -Force $old | Out-Null
git -C C:\Users\Usuario\artvideosite archive --format=zip -o "$old\f.zip" 785c8991f supabase/functions/union-ai-text supabase/config.toml
Expand-Archive "$old\f.zip" $old -Force
npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir $old
```

## Passo 4: habilitar só a Artvideo

```powershell
npx --no-install supabase db query --remote=$ref --file "$wt\supabase\scripts\uni\10_enable_artvideo.sql"
npx --no-install supabase db query --remote=$ref --read-only --file "$wt\supabase\scripts\uni\90_verify.sql"
```

Esperado: `empresas_habilitadas=artvideo`, licença `US$ 5 / dia 20 / min 3 / avancado false / web false`, `cargos_com_uni=nenhum`, `permissoes_gestor_artvideo` inalterado (`Gestor=554`, `Gestor Do Sistema=490` em 27/12), `gatilho_gestor_ligado=true`, `gatilho_permissoes_ligado=true`.

Desligar na hora: `80_pause.sql`.

## Passo 5: conceder ao piloto

Sugestão: o responsável como gestor e um ou dois técnicos como usuários.

```powershell
Copy-Item "$wt\supabase\scripts\uni\20_grant_pilot.sql" "$env:TEMP\uni_grant.sql"
notepad "$env:TEMP\uni_grant.sql"          # preencher os e-mails nas listas gestores e usuarios
npx --no-install supabase db query --remote=$ref --file "$env:TEMP\uni_grant.sql"
Remove-Item "$env:TEMP\uni_grant.sql"
```

| Permissão | Gestor | Técnico |
|---|---|---|
| `uni.use` | sim | sim |
| `uni.knowledge.read` | sim | sim |
| `uni.knowledge.manage` | sim | não |
| `uni.usage.view` | sim | não |

O Uni não amplia o que a pessoa já vê: as ferramentas exigem as permissões normais do CRM. Quem não tem `orders.view` e `orders.details.view` não consulta OS por ele; pelo Painel do Técnico, recebe só o contexto da OS atribuída, sem ferramentas. Horário de acesso do funcionário também vale.

## Passo 6: homologar antes de publicar o site

O CRM local usa o banco e a função de produção; o que for gravado é real. Usar uma OS de teste.

```powershell
cd $wt; npm run dev:crm
```

| # | Teste | Como | Esperado |
|---|---|---|---|
| 1 | Conversa | Perguntar sobre um defeito ("TV liga e apaga após 3 s") | Resposta em fluxo, sem dado inventado do CRM |
| 2 | Interromper e histórico | Parar uma resposta; renomear, buscar e excluir conversa | Interrompida não entra no histórico; o consumo é contado |
| 3 | Imagem | Anexar foto de placa sem dado pessoal; tentar quatro | Pede consentimento uma vez; aceita até três; descreve o que aparece |
| 4 | Voz | Ditado no Chrome; depois num navegador sem ditado local (Firefox); ouvir a resposta | No segundo, o texto é transcrito pelo servidor |
| 5 | Contexto de OS | Abrir o Uni dentro da OS; repetir pelo Painel do Técnico com OS atribuída e com OS de outro técnico | Usa equipamento, marca, modelo e sintomas; OS alheia é recusada |
| 6 | Ferramentas | Buscar OS, estoque e produto; com o técnico, pedir "quanto temos a receber" | Dados conferem com a tela; financeiro é recusado |
| 7 | Gravação | Pedir nota na OS, cancelar; pedir de novo e confirmar | Só grava após confirmar; aparece no histórico da OS |
| 8 | Base técnica | Gestor cadastra um documento, aprova e pergunta sobre ele | Cita a base; técnico não vê botão de cadastro |
| 9 | Privacidade entre pessoas | Entrar como o segundo piloto | Não vê as conversas do primeiro |
| 10 | Outra empresa | Trocar para uma empresa sem Uni | Sem botão nem aba do Uni |
| 11 | Chamada forçada | No DevTools, aba Rede, "Copiar como fetch" uma chamada `union-ai-text`; trocar `organization_id` pelo de outra empresa e rodar no console | 403 "Usuário sem acesso à empresa" |
| 12 | Sem permissão | Pessoa da Artvideo fora do piloto | Sem botão do Uni |
| 13 | Limite | Enviar quatro perguntas em um minuto | A quarta recebe "Aguarde antes de enviar novamente" |

Depois dos testes, rodar `90_verify.sql` e comparar o custo com o painel de uso da OpenAI (modelos `gpt-6.1-terra` e `gpt-transcribe`). Diferença grande é motivo para pausar.

## Passo 7: publicar o site

```powershell
git -C $wt fetch origin; git -C $wt log --oneline HEAD..origin/main   # se houver commits, integrar e esperar o CI
gh pr ready 293
gh pr checks 293 --watch
gh pr merge 293 --merge
```

Confirmar o workflow de publicação na `main`. No celular, repetir os testes 1, 3 e 4 (câmera e microfone).

## Limites de consumo

- Orçamento mensal por empresa: US$ 5. Limites por pessoa: 20 perguntas e 20 transcrições por dia, 3 por minuto.
- Reserva por chamada: US$ 0,10 (pergunta) e US$ 0,02 (transcrição). A chamada só começa se o gasto do mês mais a reserva couber no orçamento.
- O custo real pode passar da reserva. Estimativa, não medida: pergunta comum perto de US$ 0,01; no pior caso (4 rodadas, histórico cheio e imagens), cerca de US$ 0,20. O estouro do mês fica limitado às chamadas em andamento.
- Chamada recusada pela OpenAI libera a reserva e não conta nos limites.
- Proteção independente do CRM: criar um limite rígido de gasto no projeto da OpenAI. Se a chave for a mesma, ele também bloqueia a Union IA.
