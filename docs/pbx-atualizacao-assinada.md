# Atualização assinada da VPS do PABX

A administração da Union atualiza a VPS compartilhada pelo CRM (Integrações > PABX > Infraestrutura). Nenhuma empresa cliente vê ou aciona essa área, e não existe terminal remoto: o CRM só registra duas operações, **instalar uma versão publicada** ou **reverter**.

## Como funciona

1. **Publicação** (GitHub, workflow "Publicar versão do PABX"): roda os testes, monta um pacote determinístico (módulos, instalador, units e chaves públicas), assina o manifesto com Ed25519 e envia à função `union-pbx-release`, que confere assinatura, tamanho, SHA-256 e sequência antes de guardar no bucket privado `pbx-releases`.
2. **Pedido** (CRM): a administração da Union atualiza agora, agenda (até 30 dias) ou liga a atualização automática. A automática nasce desligada e tenta cada versão uma única vez.
3. **Entrega**: a VPS pergunta ao CRM se há pedido (a comunicação sempre parte dela) e recebe o manifesto, a assinatura e um endereço temporário do pacote.
4. **Instalação** (`union-pbx-updater.service`): a VPS confere a assinatura com a chave pública **que ela já tem**, recusa repetição e retrocesso, baixa só do armazenamento do CRM, espera não haver chamadas e executa o mesmo `install-provisioner.sh` da instalação manual (backup, migração, janela sem chamadas, validação e rollback).
5. **Conclusão**: só aparece como "Concluído" quando a própria VPS informa a versão nova, sem arquivos divergentes.

Uma versão retirada ou cancelada não é instalada: antes de alterar a VPS o atualizador exige a confirmação do CRM. A entrega espera a operação de empresa em andamento. Pedidos, cancelamentos, publicação e retirada ficam na trilha de auditoria do PABX.

Estados: Na fila, Aguardando janela sem chamadas, Baixando, Validando assinatura, Verificando compatibilidade, Criando backup, Migrando, Instalando, Validando serviços, Concluído, Falhou, Revertendo, Revertido e Cancelado. Cancelar só é possível antes de a instalação começar; sem relato há 15 minutos, encerra na hora. Sem retorno por 12 horas, ou depois de seis entregas sem resposta, o pedido vira "Falhou".

## Confiança e chaves

- A chave **privada** existe apenas no ambiente `pbx-release` do GitHub, que exige aprovação antes de cada publicação e só aceita a `main`. Não fica no repositório, no banco, no CRM nem na VPS.
- A chave **pública** fica em `scripts/union-pbx-agent/release-keys.json` (copiada para `/etc/union-pbx-agent/release-keys.json` na VPS) e espelhada em `supabase/functions/_shared/pbx-release-keys.ts`.
- O banco e a função de publicação não são a fonte de confiança: a VPS confere tudo de novo.
- Os pacotes e o registro do que está instalado ficam em `/var/lib/union-pbx-updater` (0700), fora do que os agentes por empresa conseguem gravar.
- Reverter nunca restaura a lista de chaves anterior: uma revogação continua valendo.

### Configuração inicial (uma vez)

No Git Bash, na raiz do repositório, com o `gh` autenticado como administrador:

```bash
bash scripts/union-pbx-agent/setup-release-key.sh
```

Para conferir que o segredo e a chave pública combinam, sem publicar, rode o workflow com **Somente verificar a assinatura** depois de publicar a função.

O script cria o ambiente protegido, grava o segredo, apaga a chave privada e registra a pública. Depois: commit dos dois arquivos de chave pública, merge na `main`, publicação da função `union-pbx-release` e **só então** a instalação manual abaixo, para a VPS já receber a chave.

### Troca de chave

1. `bash scripts/union-pbx-agent/setup-release-key.sh --rotate` (grava no outro espaço, "principal" ou "reserva"); commit, merge e publicação da função.
2. Publicar uma versão **assinada com a chave antiga** e atualizar a VPS: é ela que entrega a chave nova.
3. Daí em diante publicar escolhendo o espaço da chave nova.

### Revogação (chave comprometida)

Acrescentar o `id` da chave em `revoked` nos dois arquivos, publicar a função e, se a VPS ainda confiar nela, instalar manualmente (`install-provisioner.ps1`) uma versão com o arquivo atualizado. Uma versão assinada por outra chave já confiada também entrega a revogação. Chaves só chegam à VPS dentro de pacote assinado ou pela instalação manual.

## Última instalação manual

O atualizador precisa chegar à VPS uma vez pelo caminho antigo (PowerShell, na raiz do repositório):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereço> -Port <porta> -CheckOnly
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereço> -Port <porta>
```

`-Rollback` desfaz a última publicação. Confirme no CRM que a VPS informa a versão e, na VPS, `systemctl is-enabled union-pbx-updater`.

## Publicar uma versão

1. Mudou um módulo do agente: ajustar `VERSION` em `release.py` e rodar `python3 -B scripts/union-pbx-agent/release.py write`.
2. Merge na `main`.
3. GitHub > Actions > "Publicar versão do PABX" > informar as notas > aprovar o ambiente `pbx-release`.
4. No CRM, atualizar a VPS.

A sequência é o número da execução do workflow. Se o workflow for renomeado ou recriado, a numeração volta a 1 e a publicação é recusada: nesse caso, somar um deslocamento à `SEQUENCE` no arquivo do workflow.

## Falhas e recuperação

| Situação | O que acontece |
|---|---|
| Assinatura, hash, sequência ou versão inválidos | Recusado antes do instalador; nada muda. |
| Chamadas ativas | Espera até 6 horas; se surgir chamada durante a instalação, desfaz e tenta de novo. |
| Falha na instalação ou na validação | O instalador restaura o backup: estado "Revertido". |
| Atualizador morto ou VPS reiniciada no meio | A unit volta: retoma o pedido e, se a instalação tinha começado, desfaz **somente o que aquela publicação gravou**. Depois de três interrupções, desiste. |
| CRM inacessível no fim | O resultado fica guardado e o provisionador o reenvia. |
| Versão ruim já instalada | Botão "Reverter" (usa o backup local) e "Retirar" na lista de versões. |
| Atualizador sem responder | Cancelar o pedido; é encerrado em até 10 minutos ou, repetindo o cancelamento após 15, na hora. |

Diagnóstico na VPS: `journalctl -u union-pbx-updater -n 100` e `cat /var/lib/union-pbx-agent/updates/status.json`. Reversão manual: `install-provisioner.ps1 -Rollback`.

## Testes

`test_updater.py` (assinatura, adulteração, chave revogada, repetição, retrocesso, chamadas, cancelamento, interrupção, reversão), `test_install_provisioner.py`, `test_signed_releases_database.sql` (autorização, estados, agendamento, conclusão confirmada) e `src/features/telephony/domain/pbx-releases.test.mjs`. Nenhum deles comprova chamada telefônica real.
