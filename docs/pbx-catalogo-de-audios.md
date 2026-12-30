# Catálogo central de áudios e versão única da VPS

## O que é

A Union publica os áudios de voz e música de espera uma vez, no CRM, e define quem pode usar. A VPS baixa o que precisa e publica as prévias sozinha; não há mais script manual por empresa.

- **CRM:** Integrações > PABX > **Catálogo de áudios** (administração da Union) e Infraestrutura PABX > **Versões**.
- **Empresa:** os áudios disponíveis aparecem nos seletores da recepção da fila e dos fluxos de chamada.
- **Banco:** migration `20261231210000_pbx_audio_catalog.sql`. Arquivos no bucket privado `pbx-audio-catalog`, nomeados pelo SHA-256.
- **Envio:** só pela função `union-pbx-audio-catalog`, que autoriza, valida o WAV (PCM 16 bits, mono, 8 kHz; avisos até 60 s, música até 180 s) e registra a versão.

## Regras

| Assunto | Regra |
|---|---|
| Disponibilidade | Só Union, empresas selecionadas ou todas. Disponibilizar **não** ativa o áudio em fila ou fluxo. |
| Áudio próprio | A empresa precisa de `pbx.manage` e da liberação da Union (desligada por padrão). Nunca vira global. |
| Nova versão | Vai para quem usa e ainda tem acesso. A aplicação na central espera não haver chamadas. |
| Retirada de acesso | Quem já usa continua na versão aplicada, sem receber versões novas. A fila não fica sem áudio. |
| Destino indisponível | Um fluxo com fila ou ramal de destino indisponível fica na versão anterior e não impede as demais empresas. Salvar o áudio de novo retoma. |
| Exclusão | Áudio em uso não é excluído; desative-o. |
| Permissões | Nenhuma chave nova e nenhum cargo alterado. Catálogo e infraestrutura são da administração da plataforma. |

## Áudios próprios e limite por empresa

- A empresa gerencia os próprios áudios em **PABX → Configurações → Áudios próprios**: enviar, editar, substituir o arquivo, ouvir, ativar ou desativar, ver onde é usado e excluir o que não está em uso. Enviar, substituir e editar exigem `pbx.manage` e a liberação da Union; excluir exige `pbx.manage`.
- A empresa não vê nem altera áudios de outra empresa, e não altera os da Union.
- A Union define o limite de cada empresa em **Catálogo de áudios → Empresas**, em MB ou GB, ou **Ilimitado**. Sem configuração, não há limite: nenhuma empresa recebeu limite na publicação.

### Como o armazenamento é contado

- Contam só os áudios próprios da empresa. Áudios globais e exclusivos publicados pela Union não contam.
- Cada arquivo distinto (SHA-256) conta uma vez por empresa, em qualquer versão guardada. **Versões anteriores contam**, porque continuam guardadas e podem estar em uso.
- Dois áudios com o mesmo arquivo na mesma empresa contam uma vez. O mesmo arquivo em outra empresa conta nas duas: a cota é lógica, mesmo que o arquivo seja físico único.
- Excluir um áudio sem uso libera o espaço.
- No limite, só é recusado o que aumenta o consumo. Reduzir o limite abaixo do que já está ocupado não apaga nem desativa nada.
- O banco confere o limite no registro, sob trava por empresa, para envios simultâneos não o ultrapassarem.
- Arquivo sem nenhuma versão (áudio excluído ou envio recusado) é removido do bucket um dia depois, na próxima publicação.
- Um áudio próprio desativado pela Union fica bloqueado: só a Union o reativa.

## Na VPS

- `audio_catalog.py`: cache em `/var/lib/union-pbx-agent/audio-cache` (cópias sem uso há 30 dias são removidas), conferência de SHA-256 e formato antes do uso, gravação atômica.
- Música de espera: uma seção por empresa em `/etc/asterisk/musiconhold.d/uw-union.conf`, incluído pelo `musiconhold.conf`. Aplicada com `moh reload`, sem reiniciar o Asterisk e só sem chamadas.
- O agente só anuncia o catálogo quando tem onde gravar e o pacote de voz padrão está íntegro. Antes disso o CRM recusa a escolha com a mensagem de atualização do agente.
- Prévias: a cada 10 minutos o agente informa o que a central realmente toca e envia só o que mudou. `publish_queue_periodic_previews.py` continua disponível para diagnóstico e agora resolve a organização principal (`/etc/union-pbx-agent/agent.json`) e as isoladas (`tenants/<id>`).

### Versão única

`scripts/union-pbx-agent/release.json` lista a versão e o SHA-256 de cada módulo. Depois de alterar um módulo, gerar de novo:

```sh
python -B scripts/union-pbx-agent/release.py write
```

O provisionador informa a versão instalada e os arquivos divergentes; o CRM compara com a oficial. Divergência de **módulo** é mostrada e se corrige instalando uma publicação assinada; os arquivos gerados do Asterisk têm a conferência descrita adiante.

### Atualização

Na raiz do repositório, na máquina com acesso SSH à VPS:

```powershell
# Só confere e lista o que mudaria.
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereco-da-vps> -CheckOnly
# Instala, em horário sem chamadas.
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereco-da-vps>
# Volta à versão anterior.
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereco-da-vps> -Rollback
```

O instalador atualiza todos os módulos de uma vez, com backup, pausa só os serviços do PABX da Union e não reinicia o Asterisk nem a VPS. `-Rollback` é recusado enquanto alguma fila usar música do catálogo: troque a música no CRM antes.

### Migração dos arquivos gerenciados (2.0.1)

Os agentes geram quatro arquivos do Asterisk por perfil (SIP, discagem interna, filas e discagem das filas). Um arquivo só é regravado quando algo daquele tipo muda no CRM, então pode continuar no formato de um gerador antigo. A verificação de instalação compara cada arquivo, byte a byte, com o que a versão nova geraria.

`managed_migrations.py` converte só o que consegue explicar: aplica ao formato atual as transformações inversas registradas e exige reproduzir o arquivo do disco byte a byte. Edição manual ou formato desconhecido continua bloqueando, com o trecho diferente exibido (segredos ocultados).

| Migração | Arquivo | O que muda na ligação |
| --- | --- | --- |
| `toque-sem-pausa` | filas | acaba a pausa de 5 segundos entre um toque e outro |
| `toque-continuo-em-espera-sem-limite` | filas | toque simultâneo sem tempo máximo não é interrompido |
| `opcao-de-aviso-aleatorio` | filas | nada |
| `fila-no-historico` | discagem das filas | o histórico passa a marcar a fila; o áudio não muda |
| `variavel-interna-sem-uso` | discagem das filas | nada |
| `espera-sem-limite-escrita-como-zero` | discagem das filas | nada |
| `quem-liga-ouve-chamando` | discagem das filas | quem liga ouve o toque de chamada em vez de ser atendido na hora com música de espera |

- `-CheckOnly` confere **todos** os perfis e arquivos, lista as migrações e os bloqueios de uma vez e não altera nada.
- A instalação migra com os agentes parados e sem chamadas, guarda os originais no backup da própria instalação e confirma no Asterisk (recarga só da fila alterada e do dialplan). Qualquer falha restaura arquivos e módulos. `-Rollback` também restaura os arquivos.
- Repetir a instalação não migra nada de novo.
- Mudou o formato gerado? Registre a transformação inversa em `managed_migrations.py`; `test_managed_migrations.py` falha enquanto o formato congelado não for atualizado.

**Relação com o erro 403 (25/12).** O agente de uma empresa só anuncia o perfil isolado quando os arquivos em disco são iguais aos que ele geraria. Após um reinício com código novo, a discagem da fila da Artvideo não tinha a marca de histórico; o agente anunciou protocolo 1 e o backend recusou com 403. Foi corrigido à mão e o PR #428 passou a bloquear a atualização nesses casos, sem ter como migrar. A instalação principal não passa por essa checagem em operação, por isso os arquivos antigos dela nunca deram erro e só apareceram na primeira verificação completa.

## Avisos padrão da empresa (2.2.0)

Os avisos exclusivos da Union (atendentes ocupados, aviso de espera e tempo excedido) vinham de dois pacotes instalados na VPS. Passam para o catálogo, sem mudar o que toca:

1. A central informa o que usa por função e voz; o que ainda vem do pacote é enviado **uma única vez**, byte a byte, pela função `union-pbx-queue-preview` (assinada pelo agente; só a empresa operadora).
2. O banco registra um áudio exclusivo e o marca como **aviso padrão** (`pbx_audio_org_defaults`, migration `20261231260000`). Repetir o envio não altera nada.
3. A central baixa o padrão e o usa nas filas sem escolha própria. Como os bytes são os mesmos, o arquivo instalado tem o mesmo nome e a configuração gerada não muda.
4. O pacote local continua na VPS como reserva; não é apagado.

Publicar uma nova versão do áudio atualiza o padrão e reaplica só as filas que o tocam (mesma voz, recepção ativa e sem escolha própria). Enquanto a central não tiver o aviso vigente, a recepção dessas filas espera; desativações não esperam. Um aviso padrão não pode ser excluído, mudar de voz nem ir para uma categoria incompatível.

**Como comprovar a equivalência em produção:** depois da primeira sincronização, o catálogo mostra os áudios como "Aviso padrão" e nenhuma fila precisa ser reaplicada.

## Disco da VPS (2.2.0)

- **Cópia única:** uma vez por dia, sem chamadas, arquivos de áudio idênticos passam a compartilhar o mesmo conteúdo em disco (`audio_store.py`, por hardlink). Os nomes usados pelo Asterisk não mudam.
- **Limpeza:** só sai o que ficou **continuamente** sem referência por 30 dias nas configurações, no estado dos agentes e nos backups de instalação. Se alguma referência não puder ser lida, nada é removido.
- **Reserva para gravações:** abaixo da reserva (padrão 5 GiB, de 1 a 50 GiB, em **Infraestrutura PABX**), só a gravação nova deixa de começar; a ligação segue. O alerta aparece abaixo da reserva, perto dela e com disco acima de 80%.

## Conferência dos arquivos gerados (2.2.0)

A cada 6 horas, sem chamadas, `reconcile.py` confere os quatro arquivos de cada central.

| Situação | O que acontece |
| --- | --- |
| Formato antigo conhecido do próprio gerador | Regravado, com cópia em `backups/reconcile-<momento>` e histórico em `reconcile-history.json` |
| Alterado fora do Union World | Mantido como está; aparece como alerta na infraestrutura |
| Arquivo ausente ou problema de telefonia | Informado; nada é regravado naquela central |
| Chamadas em andamento | Adiado |

Desfazer uma correção, na VPS, como root: `python3 /opt/union-pbx-agent/reconcile.py --restore reconcile-<momento>`.

**Central principal:** o perfil sem sufixo entra no inventário da VPS, e o provisionador aceita só **validar** essa empresa, para nunca criar um segundo agente.

## Ordem de publicação

Banco, funções (`union-pbx-audio-catalog`, `union-pbx-queue-preview`, `union-pbx-agent`, `union-pbx-provisioner`), site e, por último, a VPS. Entre o site e a VPS as telas funcionam como antes e avisam que o agente precisa ser atualizado.

## Reversão

Na ordem, para não deixar fila sem aplicação:

1. No CRM, trocar as escolhas do catálogo por outras opções e aguardar as centrais aplicarem.
2. `install-provisioner.ps1 -Rollback` na VPS.
3. Publicar o site e as funções anteriores (reverter o PR).
4. Manter as tabelas. Elas não afetam o código anterior. Removê-las apaga o histórico e só se faz com pedido explícito, depois de exportar `pbx_audio_selections` e `pbx_catalog_audio_audit`. Os arquivos do bucket são removidos pela API de Storage.

## Limites conhecidos

- Os pacotes locais dos avisos exclusivos continuam na VPS e o código ainda os reconhece; a retirada espera a equivalência comprovada em produção.
- A prévia de um aviso padrão recém-publicado aparece depois que a central o baixa.

## Testes

- `scripts/union-pbx-agent/test_audio_catalog.py` e `test_install_provisioner.py`.
- `scripts/union-pbx-agent/test_audio_catalog_pg.sh` (banco descartável, no CI; inclui áudios próprios e limite).
- `src/features/telephony/domain/pbx-audio-catalog.test.mjs` e `central-status.test.mjs`.
- `test_audio_store.py`, `test_reconcile.py` e os testes de banco `test_vps_storage_database.sql` e `test_audio_defaults_database.sql`.
- Chamadas reais, música e avisos precisam ser conferidos em um telefone após a atualização da VPS.
