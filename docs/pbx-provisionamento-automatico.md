# Provisionamento automático do PABX multiempresa

Status: **implementado no código; instalação única na VPS e validação em produção pendentes** (ver "Pendências e limites").

Depois de instalar o **provisionador central** uma única vez na VPS, ativar o PABX de qualquer empresa é feito só pelo CRM (botão **Ativar central**). Nenhum acesso SSH, comando Python, chave pública ou autorização manual é exigido de administradores de empresa.

## Visão geral

```
CRM (administrador geral) ── RPC ──► Supabase (jobs, etapas, auditoria)
                                          ▲
VPS: union-pbx-provisioner (1 por VPS) ───┘  consulta assinada (Ed25519) pela Edge Function
        │  union-pbx-provisioner  (a VPS inicia a conexão; nenhuma porta nova é aberta)
        └─ executa operações fixas: agent.py init/configure, systemctl da unidade da empresa,
           cópia/validação de arquivos do Asterisk — nunca comandos recebidos do CRM
```

- **Identidade da VPS**: par Ed25519 próprio, gerado na VPS. A chave pública é cadastrada com um **token de uso único** (30 min, guardado só como hash) emitido pelo CRM em Integrações → PABX → Infraestrutura → Cadastrar VPS.
- **Identidade de cada empresa**: perfil exclusivo (`/etc/union-pbx-agent/tenants/<empresa>/`), unidade `union-pbx-agent@<empresa>.service` e par Ed25519 gerado na VPS. A chave **privada nunca sai da VPS**; só a pública é registrada em `pbx_agents` por RPC exclusiva do serviço.
- **Fila persistente** (`pbx_provisioning_jobs`): uma operação ativa por empresa (índice único parcial) e uma por VPS; chave de idempotência por pedido; lease de 10 min com recuperação automática; até 3 tentativas com espera crescente.
- **Etapas reais** (`pbx_provisioning_steps`): Preparando central → Criando perfil exclusivo → Configurando comunicação segura → Iniciando serviços → Validando conexão → Central ativada. O CRM só mostra o que a VPS reportou; nada é simulado.
- **Auditoria imutável** (`pbx_provisioning_audit`): triggers bloqueiam UPDATE, DELETE e TRUNCATE inclusive para `service_role`.

## Estados exibidos

Não ativada · Aguardando provisionamento · Provisionando · Ativa · Desconectada · Falha na configuração · Suspensa. A **liberação do módulo** (comercial, `organization_modules`) é independente da **ativação técnica** (`pbx_centrals`).

## Operações permitidas (lista fechada)

`provision`, `restart`, `validate`, `suspend`, `resume`, `revoke`, `rotate_key`, `update_agent`. O provisionador valida cada comando contra uma lista de permissões (`validate_argv`), sem shell, com parâmetros estritos (UUID canônico). Ações do CRM e da VPS repetem as regras no banco.

## Compatibilidade com centrais existentes (Artvideo e Union)

- A migração **adota** centrais já com agente habilitado (`source='adopted'`, ativa, assistente inicial dispensado) sem tocar em chaves, credenciais, `pbx_agents` ou serviços.
- Centrais adotadas só aceitam validar, reiniciar o serviço, suspender e reativar. **Não** são reprovisionadas, rotacionadas nem revogadas por este fluxo; a central da plataforma (Union, protocolo legado sem `--profile`) só aceita validar.
- A recuperação manual (comandos e chaves) continua existindo, **apenas** dentro do modal de infraestrutura, para o administrador geral.

## Segurança

- Funções `SECURITY DEFINER` com `search_path=''`; RLS ligada e sem acesso direto de `anon`/`authenticated` às tabelas novas; RPCs do CRM exigem administrador da plataforma; RPCs da VPS só `service_role`, chamadas pela Edge Function depois da verificação da assinatura.
- Edge Function `union-pbx-provisioner`: assinatura Ed25519 sobre `tempo\nsequência\ncorpo`, janela de ±120 s, sequência monotônica com barreira atômica anti-repetição, métricas filtradas (apenas números conhecidos), ações fechadas.
- Rotação de chave escalonada: a chave nova fica pendente (`next_public_key`) e é promovida na primeira assinatura válida, sem janela sem comunicação. Revogar uma central exige chave nova na próxima ativação.
- Segredos, chaves privadas e credenciais SIP nunca aparecem em logs, respostas, etapas ou auditoria (`pbx_safe_text` limita e sanitiza textos livres).
- Unidade systemd do provisionador: `NoNewPrivileges`, `ProtectSystem=strict`, `MemoryMax=96M`, `CPUQuota=25%`, limite de taxa de log; consulta adaptativa (3/12/30 s) para economizar Supabase e CPU.

## Confiabilidade

Idempotência (job, registro de agente e `agent.py init`), recuperação de job interrompido (heartbeat devolve lease vencido à fila), backup dos arquivos do Asterisk antes de alterar (com poda), reversão segura (só restaura `pjsip.conf` se o arquivo ainda for o gerado pela própria operação), espera por zero chamadas ativas antes de recarregar (até 8 min) e reconciliação periódica do estado desejado do CRM com o real da VPS (somente centrais `provisioned`, com recuo exponencial). O Asterisk nunca é reiniciado por inteiro; só o serviço da empresa.

## Instalação única na VPS (PowerShell, a partir da raiz do repositório)

```powershell
# 1) Somente conferir a VPS e o pacote (não instala nada, não pede token):
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereco-da-vps> -CheckOnly
# 2) No CRM: Integrações > PABX > Infraestrutura PABX > Cadastrar VPS (copiar o token, vale 30 min)
# 3) Instalar (o token é digitado de forma oculta e vai por entrada padrão):
powershell -ExecutionPolicy Bypass -File scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost <endereco-da-vps>
```

O instalador é idempotente, faz backup, confere a integridade (SHA-256), não altera Asterisk, `pjsip`, filas, chaves nem os agentes existentes, e confere que as unidades das empresas continuam no mesmo estado. Depois disso nenhuma outra visita à VPS é necessária.

## Várias VPS

Cada VPS tem identidade, capacidade (`max_centrals`) e fila próprias; a empresa é atribuída à VPS ativa, recente e com menos centrais, e permanece nela. Cadastrar outra VPS repete o mesmo procedimento.

## Testes

- `src/features/telephony/domain/central-status.test.mjs` e `pbx-provisioning-contract.test.mjs` (regras de domínio, RLS/grants, função de borda, provisionador, instaladores, interface sem comandos na tela comum).
- `scripts/union-pbx-agent/test_provisioner.py` (34 testes com VPS e API simuladas: ordem das etapas, idempotência, perfis existentes intocados, isolamento entre empresas, reversões, chamadas ativas, suspensão, revogação, chave nova).
- `scripts/union-pbx-agent/test_central_provisioning_pg.sh` (PostgreSQL descartável no CI): ativação, idempotência, concorrência, falha e nova tentativa, recuperação de lease, isolamento entre empresas e VPS, adoção sem alterar o agente existente, suspensão/reativação/rotação/revogação, auditoria imutável, privilégios de `anon`/`authenticated`/`service_role`.

## Pendências e limites conhecidos

- **Validação em produção**: o provisionamento real (nova empresa, reinício da VPS, reconexão) só pode ser comprovado depois da instalação única na VPS.
- **Suspensão** para o serviço da empresa e desabilita o agente, mas ramais já instalados continuam funcionando até uma desativação de telefonia separada.
- **`update_agent`** reinicia a unidade da empresa para carregar a versão instalada; ainda não há canal assinado para distribuir uma versão nova do agente a partir do CRM.
- O provisionamento aguarda zero chamadas ativas porque `agent.py` recusa recarregas com chamadas em andamento.
- Centrais adotadas dependem do inventário do provisionador para aparecerem vinculadas à VPS.
