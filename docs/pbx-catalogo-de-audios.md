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

O provisionador informa a versão instalada e os arquivos divergentes; o CRM compara com a oficial. A divergência é mostrada, não corrigida sozinha.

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

## Ordem de publicação

Banco, funções (`union-pbx-audio-catalog`, `union-pbx-queue-preview`, `union-pbx-agent`, `union-pbx-provisioner`), site e, por último, a VPS. Entre o site e a VPS as telas funcionam como antes e avisam que o agente precisa ser atualizado.

## Reversão

Na ordem, para não deixar fila sem aplicação:

1. No CRM, trocar as escolhas do catálogo por outras opções e aguardar as centrais aplicarem.
2. `install-provisioner.ps1 -Rollback` na VPS.
3. Publicar o site e as funções anteriores (reverter o PR).
4. Manter as tabelas. Elas não afetam o código anterior. Removê-las apaga o histórico e só se faz com pedido explícito, depois de exportar `pbx_audio_selections` e `pbx_catalog_audio_audit`. Os arquivos do bucket são removidos pela API de Storage.

## Limites conhecidos

- Não há cota de áudios próprios por empresa.
- Cada central mantém a própria cópia do arquivo, sem deduplicação em disco entre empresas.
- Os avisos complementares exclusivos que já existiam para uma empresa continuam definidos no código do agente.

## Testes

- `scripts/union-pbx-agent/test_audio_catalog.py` e `test_install_provisioner.py`.
- `scripts/union-pbx-agent/test_audio_catalog_pg.sh` (banco descartável, no CI).
- `src/features/telephony/domain/pbx-audio-catalog.test.mjs`.
- Chamadas reais, música e avisos precisam ser conferidos em um telefone após a atualização da VPS.
