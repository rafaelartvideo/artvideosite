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

## Publicação de 28/12/2026 (banco e funções)

Os passos 1 a 5 acima são o histórico da primeira ativação. Depois dela foram publicados, com autorização do responsável, **sem merge e sem publicar o CRM**:

| Item | Situação |
|---|---|
| `20261228200000_uni_manual_access.sql` | aplicada |
| `20261228200100_document_ai_module.sql` | aplicada |
| `20261228210000_uni_operations.sql` | aplicada |
| `union-ai-expense` | v18 (antes v17) |
| `union-ai-text` | v31 (antes v30) |

Até a publicação do site, os botões antigos da Union IA no CRM publicado (Teste e Cti) respondem "A Union IA foi descontinuada". Janela aceita pelo responsável.

Voltar as funções à versão anterior (cópia local em `C:\Users\Usuario\uni-rollback\2026-12-28-antes`; as migrations são aditivas e permanecem):

```powershell
$old = "C:\Users\Usuario\uni-rollback\2026-12-28-antes"
npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir $old
npx --no-install supabase functions deploy union-ai-expense --remote=$ref --use-api --workdir $old
```

## Homologação da despesa (antes do merge)

Usuário do piloto, `npm run dev:crm`, empresa Artvideo. **Os dados são reais**: usar valor pequeno e cancelar cada lançamento depois, em Financeiro, pela ação "Cancelar baixa" (despesa paga; pede a senha de cancelamento) ou "Cancelar lançamento" (em aberto).

1. "Registra uma despesa de 1 real de combustível, paga hoje via Pix". Não há categoria "combustível": o Uni deve perguntar ou indicar uma existente (ex.: "Despesas operacionais"). Na prévia, o Pix sai da conta "Pagamentos de Ordem de Serviço", padrão dessa forma; para outra, dizer qual.
2. "Na verdade foi 2 reais": a prévia anterior deve ficar substituída.
3. Confirmar no cartão, abrir o lançamento pelo link, conferir a baixa e anexar um comprovante.
4. Repetir o mesmo pedido: deve aparecer o aviso de possível duplicidade.
5. Pedir uma despesa sem forma de pagamento: o Uni deve perguntar.
6. Repetir o passo 1 por voz; dizer "sim" não deve gravar.
7. Conferir consumo (canal e ferramenta) e a trilha em `uni_audit`.

Pagamento em dinheiro usa o "Caixa PDV", que exige caixa aberto.

## Homologação das correções (voz, layout, opções e origem)

### Parte A: sem mudar nada em produção

Usa a função v31 já publicada. A transcrição e as perguntas consomem o limite e **são chamadas reais**.

```powershell
cd C:\Users\Usuario\artvideosite-wt\uni-agent-catalog; npm run dev:crm
```

Entrar com o usuário do piloto, na Artvideo, primeiro no Brave do Windows e depois no Chrome.

| # | Teste | Esperado |
|---|---|---|
| 1 | Microfone, permitir, falar, "Concluir" | Barras acompanham a voz, o tempo corre, o texto entra no campo e nada é enviado |
| 2 | Digitar algo antes e gravar | O texto digitado permanece; a transcrição vem depois |
| 3 | Gravar e cancelar; gravar e fechar o Uni | O indicador de microfone do navegador apaga; nada é transcrito |
| 4 | Negar a permissão | Aviso claro e campo liberado; nada fica em "Ouvindo…" |
| 5 | Três gravações seguidas | Todas funcionam |
| 6 | "Ouvir" uma resposta, pausar, continuar, parar, fechar | O som para na hora |
| 7 | Janela larga, estreita e celular; tema claro e escuro | Uma só rolagem, sem rolagem horizontal; histórico sobreposto quando estreito |

Com a v31, não aparecem o nome da empresa, a lista de ferramentas nem as opções clicáveis, e o histórico só traz cartões pendentes. Isso é esperado até a Parte B.

### Parte B: exige autorização (banco → função)

Preparar o terminal como no início deste arquivo. A função publicada deve ser a `union-ai-text` v31; outra versão significa que alguém publicou depois: parar.

```powershell
npx --no-install supabase functions list --remote=$ref
npx --no-install supabase db query --remote=$ref --file "$wt\supabase\migrations\20261229000000_uni_entry_origin.sql"
npx --no-install supabase migration repair --status applied 20261229000000 --remote=$ref --workdir $wt
npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir $wt
```

A migration só redefine três funções (`uni_confirm_expense`, `uni_agent_usage_summary` e `search_financial_entry_page_ids_v4`); para voltar, reaplicar as definições anteriores. A função v31 é igual ao commit `09ba2b690`:

```powershell
$old = "$env:TEMP\uni-v31"; New-Item -ItemType Directory -Force $old | Out-Null
git -C $wt archive --format=zip -o "$old\f.zip" 09ba2b690 supabase/functions/union-ai-text supabase/config.toml
Expand-Archive "$old\f.zip" $old -Force
npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir $old
```

Depois, no CRM local: perguntar "em qual empresa estou?" (responde Artvideo); pedir uma despesa sem categoria e sem forma de pagamento e responder pelos botões; reabrir a conversa e conferir o estado dos cartões. Para conferir a origem e o comprovante é preciso **um lançamento real**: usar valor pequeno e cancelar depois pelo Financeiro. Não mexer na despesa de teste de R$ 2,00 de 28/12.

## Depois da homologação

Mesclar o PR #293 e publicar o CRM (passo 7 acima), somente com autorização.

## Publicação da fase de voz e licenciamento (exige autorização)

Ordem: banco → funções → piloto. O CRM só vai ao ar com o merge; a homologação da voz pode ser feita antes, com `npm run dev:crm` na branch (usa o backend de produção; `localhost` permite microfone). Preparar o terminal como no início deste arquivo. Não usar `supabase db push`.

**0. Conferir e guardar.** `union-ai-text` deve ser a v31 e `union-ai-expense` a v18 (não muda nesta fase). A cópia da v31, baixada da produção em 28/12/2026 e idêntica ao commit `09ba2b690`, está em `C:\Users\Usuario\uni-rollback\2026-12-28-v31`, junto de `funcoes_antes_das_migrations.sql` (as quatro funções substituídas, como estavam).

```powershell
npx --no-install supabase functions list --remote=$ref
```

**1. Banco**, um arquivo por vez, parando no primeiro erro:

```powershell
foreach ($m in "20261229000000_uni_entry_origin","20261229010000_uni_licensing_speech_voice") {
  npx --no-install supabase db query --remote=$ref --file "$wt\supabase\migrations\$m.sql"
  npx --no-install supabase migration repair --status applied $m.Split("_")[0] --remote=$ref --workdir $wt
}
npx --no-install supabase db query --remote=$ref --file "$wt\supabase\scripts\uni\91_verify_voice.sql"
```

Esperado: `vigia_agendada` ativa a cada 20 segundos, nenhuma sessão, recursos não definidos.

**2. Funções** (as duas). A vigia não usa login de usuário: `supabase/config.toml` define `verify_jwt = false` só para ela; conferir na lista depois de publicar.

```powershell
npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir $wt
npx --no-install supabase functions deploy union-ai-voice-watchdog --remote=$ref --use-api --workdir $wt
```

Uma chamada à vigia sem o segredo deve responder 401. Depois, testar texto e ditado no CRM.

**3. Piloto** (somente Artvideo e somente a pessoa com acesso individual): aplicar `30_voice_pilot.sql` como está. A conta é identificada pelo `uni.use` individual da ativação (sem e-mail no arquivo) e o script aborta se houver nenhuma ou mais de uma. Mantém o orçamento em US$ 5 (aborta se for outro), libera voz, leitura com voz de IA, transcrição e análise de imagens e documentos só para essa pessoa, 15 minutos de voz no mês, chamada de até 10 minutos, uma por vez, sem avançado e sem pesquisa web, e não concede permissão a ninguém.

**Voltar** (nesta ordem):

1. `81_pause_voice.sql`: desliga a voz e marca as chamadas abertas; a vigia as encerra em até 20 s. Conferir `sessoes_abertas = 0`.
2. Se o problema for a função: publicar a v31 com `npx --no-install supabase functions deploy union-ai-text --remote=$ref --use-api --workdir C:\Users\Usuario\uni-rollback\2026-12-28-v31`.
3. `85_unschedule_voice_watchdog.sql`: retira o agendamento (recusa se houver sessão aberta). A função da vigia pode ficar publicada: sem agendamento ninguém a chama.
4. Só se o comportamento antigo das funções do banco for necessário: aplicar `funcoes_antes_das_migrations.sql`. Tabelas e colunas novas ficam; são aditivas.
5. Se o site já saiu: reverter o merge do PR.

## Homologação com microfone real (depois de publicar, com autorização)

Publicado em 28/12/2026 (`union-ai-text` v32, `union-ai-voice-watchdog` v1). Iniciar o CRM local a partir da branch (usa o banco e as funções de produção; o que for gravado é real):

```powershell
cd C:\Users\Usuario\artvideosite-wt\uni-agent-catalog
npm run dev:crm
```

Abrir `http://localhost:5173/admin` no Chrome, entrar como o usuário do piloto e escolher a Artvideo. Encerrar o servidor com Ctrl+C. Limites do piloto: 15 minutos de voz no mês, 20 perguntas e 20 transcrições por dia, 3 por minuto.

Cada teste consome de verdade. Fazer na Artvideo com o usuário do piloto.

| # | Fazer | Esperado |
|---|---|---|
| 1 | "Conversar por voz" e permitir o microfone | Ícone de microfone do navegador aceso; "Ouvindo…" |
| 2 | Perguntar "quais contas vencem esta semana?" sem tocar em nada | Detecta o fim da fala, consulta e responde falando, com o cartão |
| 3 | **Conversar 7 a 8 minutos seguidos**, perguntando antes e depois de 2, 4 e 6 min; ao final, fazer uma consulta que use o CRM e retomar um assunto do começo | Nenhuma interrupção, contexto mantido e consulta funcionando; `91_verify_voice.sql`, rodado logo depois, mostra `trechos` 4 ou mais (três renovações) e `falhas_de_renovacao=0`. **É o teste que decide se o desenho basta** |
| 4 | Interromper no meio da resposta | O som para e ele passa a ouvir |
| 5 | Pedir uma despesa de R$ 1,00 e responder "sim" | A prévia aparece e **nada é gravado** até o botão; depois, descartar |
| 6 | Escrever uma pergunta, abrir a voz e perguntar "o que eu acabei de perguntar?"; depois continuar por texto | A conversa é a mesma nos dois sentidos |
| 7 | Ligar "salvar histórico" e "incluir a minha fala" | Legendas "Você: …" e histórico com as duas falas. Se não aparecerem, registrar o log: a transcrição neste tipo de chamada não foi comprovada |
| 8 | Silenciar o microfone e o som; ficar em silêncio até o limite | Nada é ouvido enquanto mudo; encerra sozinho e apaga o ícone |
| 9 | Começar uma chamada e desligar o Wi-Fi aos **1 min 45 s**; religar depois de 2 minutos | O CRM encerra e apaga o microfone; `encerradas_pela_vigia` sobe e `sessoes_abertas=0`. Se o contador não subir, a própria função encerrou antes: repetir |
| 10 | Abrir uma segunda aba e iniciar outra chamada; trocar de empresa durante uma chamada | Segunda recusada; a troca encerra a chamada |
| 11 | Viva-voz do notebook e do celular; bloquear a tela do celular | Sem eco que faça o Uni se interromper; anotar o que acontece com a tela bloqueada |
| 12 | Perguntar sobre uma foto e um PDF escolhidos em "Registros da OS" | Fotos do técnico e DANFE aparecem na lista; a análise descreve o conteúdo real |
| 13 | Conferir Consumo e o painel do provedor | Duração, tokens e custo coerentes (diferença anotada) |
| 14 | "Ouvir" uma resposta, pausar, continuar, parar e ouvir de novo | Voz em português; a repetição não gera novo consumo |

## Limites de consumo

- Orçamento mensal por empresa: US$ 5. Limites por pessoa: 20 perguntas e 20 transcrições por dia, 3 por minuto.
- Reserva por chamada: US$ 0,10 (pergunta) e US$ 0,02 (transcrição). A chamada só começa se o gasto do mês mais a reserva couber no orçamento.
- O custo real pode passar da reserva. Estimativa, não medida: pergunta comum perto de US$ 0,01; no pior caso (4 rodadas, histórico cheio e imagens), cerca de US$ 0,20. O estouro do mês fica limitado às chamadas em andamento.
- Chamada recusada pela OpenAI libera a reserva e não conta nos limites.
- Proteção independente do CRM: criar um limite rígido de gasto no projeto da OpenAI. Se a chave for a mesma, ele também bloqueia a Union IA.
