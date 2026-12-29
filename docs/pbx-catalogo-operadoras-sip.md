# Catálogo de operadoras SIP e cadastro de linha simplificado

Status: **implementado no código**. A instalação na VPS e os testes com chamadas reais são etapas de operação, descritas abaixo.

## O que muda

- **Catálogo global** de operadoras homologadas, mantido só pelo administrador da plataforma (tela **Troncos SIP** → aba **Operadoras**). Guarda apenas parâmetros técnicos: servidor, porta, protocolo, autenticação, IPs de sinalização e identificação do número. Nunca usuário, senha, número, ramal ou fila. Toda alteração tem revisão e auditoria.
- **FVX** já cadastrada: `sip2.fvx.com.br`, porta 5060, UDP, registro SIP, sinalização `208.89.105.205/32`, número identificado pela conta registrada.
- **Cadastro de linha**: a empresa escolhe a operadora, uma já cadastrada por ela ou "Configurar manualmente". Os parâmetros ficam em "Configurações avançadas". Uma configuração manual não vira operadora global.
- **Testar conexão**: mostra separadamente alcance do servidor, registro, sincronização com o Asterisk, recebimento e realização. Recebimento e realização só aparecem como testados depois de uma chamada atendida daquela conta.
- Alterar o catálogo **não** altera linhas já cadastradas.

## IP de sinalização compartilhado entre empresas

Decisão do responsável (29/12/2026): permitido **somente** quando todas as condições valem.

1. Empresas diferentes, as duas contas autenticadas por **registro SIP**, no mesmo servidor, porta e protocolo.
2. Operadora **homologada** e marcada com suporte confirmado.
3. IPs contidos nas redes publicadas pela operadora.
4. A central confirmou, há pouco, que não existe regra por IP (`identify`) sobre esses endereços nem endpoint `anonymous`.

Com autenticação exclusivamente por IP, o bloqueio entre empresas continua. A chamada recebida é identificada pela conta registrada (`line=yes` do PJSIP) e conferida pelo número de destino. Sem identificação segura, ela é recusada, nunca encaminhada por IP.

Limite conhecido: a prova da central vale no momento da ativação. Uma regra criada à mão no Asterisk depois disso só bloqueia novas ativações.

**Ordem obrigatória:** instalar a atualização na VPS **antes** de ativar a segunda empresa no mesmo IP. Sem isso o banco continua recusando, como hoje.

## Centrais criadas pelo CRM

O provisionamento automático criava apenas a configuração básica, sem modos de chamada por ramal nem telefonia universal; por isso a empresa não conseguia ativar linhas. O provisionador agora completa essas centrais sozinho:

- somente centrais `provisioned` e ativas (as adotadas, como a da Artvideo, não são tocadas);
- uma por vez e **sem nenhuma chamada em andamento** na VPS;
- o serviço da central é parado, preparado e religado; o Asterisk recarrega o PJSIP, sem reiniciar;
- em caso de falha, o serviço volta, e há até três tentativas com intervalo de 10 minutos.

## Atualização da VPS (uma vez, como root, depois do merge na `main`)

```bash
curl -fsSLo /root/install-sip-operators.py https://raw.githubusercontent.com/rafaelartvideo/artvideosite/main/scripts/union-pbx-agent/install-sip-operators.py
python3 /root/install-sip-operators.py --check
```

`--check` não altera nada. Ele confere as versões instaladas, informa se o compartilhamento de IP seria aceito e lista as centrais pendentes. Se estiver correto, sem chamadas em andamento:

```bash
python3 /root/install-sip-operators.py
```

O instalador guarda backup em `/root/pbx-sip-operators-backup-*`, para agentes, observador e provisionador, troca três arquivos Python, cria a permissão das unidades por empresa e religa tudo. Qualquer falha reverte sozinha. O Asterisk não é reiniciado nem recarregado pelo instalador.

Alguns minutos depois, repetir `--check`: a central da empresa nova deve aparecer como **preparada**.

**Voltar:** `python3 /root/install-sip-operators.py --rollback <pasta do backup>`. A permissão das unidades é mantida, porque uma central preparada nesse intervalo precisa dela.

## Roteiro de teste

1. Artvideo: conferir que as linhas continuam registradas e fazer uma chamada recebida e uma realizada.
2. Empresa nova (CTI): cadastrar a linha escolhendo **FVX**, com número, usuário e senha próprios; ativar o roteamento; usar **Testar conexão**.
3. Ligar para o número da CTI e confirmar que toca somente na CTI. Ligar para o da Artvideo e confirmar que toca somente na Artvideo.
4. Ligar de um ramal de cada empresa para fora e conferir o número de origem.
5. Se qualquer chamada cair na empresa errada: desativar o roteamento da empresa nova e desmarcar o suporte na operadora.

## Reverter o banco

A migration `20261231010000` não apaga dados. Para voltar ao comportamento anterior, em ordem: desmarcar o suporte a IP compartilhado na operadora; desativar o roteamento da segunda empresa e aguardar a drenagem; publicar uma migration nova com as definições anteriores de `private.pbx_admit_universal_telephony_poll` e `private.pbx_save_universal_telephony`.

## Testes

- `scripts/union-pbx-agent/test_sip_operators_pg.sh`: catálogo, permissões, isolamento e regras do IP compartilhado em PostgreSQL descartável (no CI).
- Testes Python do adaptador, do provisionador e dos modos de chamada.
- `npm run test:telephony`.
