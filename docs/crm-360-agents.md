# CRM 360 e agentes — implementação incremental

## Estado desta entrega (revisado em 27/12/2026)
- A Jornada do Cliente já está publicada na `main` e evoluiu além da versão inicial (agenda, equipamentos, leads e negócios). Esta entrega não a altera.
- Entra somente a fundação de agentes em `supabase/functions/_shared/crm-agents/`: allowlist de ações por papel, separação por empresa, rascunho sujeito a revisão, chave de deduplicação e adaptador da Messages API.
- Nada está ligado a uma Edge Function, a canais reais ou a um segredo: não há consumo de IA nem automação em execução. Ligar exige autorização (custo).
- A arquitetura do Uni (PR #293) é outra frente e não foi alterada. Antes de ligar os agentes, decidir qual catálogo e qual política valem, para não manter duas.

## Modelo de domínio a implementar
- Usar entities como identidade de cliente existente e legacy_customer_id para referências operacionais. Contatos e endereços permanecem nas estruturas atuais.
- Leads podem existir sem CPF e sem criar cliente automaticamente. Vincular contato, origem e evidência de identidade; não mesclar por telefone compartilhado. Aproveitar union_whatsapp_future_opportunities sem duplicar seus registros.
- Negócios separados de leads e status da OS; pipeline configurável, etapas, histórico, responsáveis, motivo de perda, valor, próximo passo, vínculo com proposta/OS/venda.
- Atividades, responsáveis, vencimento, lembretes, recorrência, segmentação, satisfação e preferências de contato.
- Jornada paginada com cursor por data e ID e referências aos objetos originais, preservando RLS de cada módulo; eventos do WhatsApp por protocolo e da telefonia por identidade confirmada.
- Novo módulo CRM com permissões dedicadas de leitura/gestão por organização e auditoria; não conceder permissões de módulos existentes implicitamente.

## Motor de automações
Evento de negócio persistido -> fila durável -> regra versionada -> condições -> proposta de ação -> autorização/consentimento -> execução idempotente -> log. Usar uma chave única por organização, versão da regra, evento e etapa; backoff, limite de tentativas, fila de erros, cancelamento e circuit breaker. Validar permissões novamente na execução. Eventos de teste não podem alcançar clientes reais. A execução de regras simples não precisa de IA.

## Agentes
Papéis iniciais: atendimento, telefonia, comercial, marketing, pós-venda, cobrança, técnico, gerencial, supervisor. Configuração e base de conhecimento por organização, sem memória compartilhada entre clientes ou empresas. Instruções versionadas e ferramentas com esquemas específicos, sem SQL arbitrário, acesso de administrador ou segredos na conversa. A autorização real deve ser construída no servidor usando as permissões do usuário/conta de serviço e o escopo da organização. Mensagens e documentos são entrada não confiável. Redigir não significa enviar.

### Claude
Utilizar o adaptador inicial Messages API para rascunhos; evoluir para tools com validação no servidor e avaliar Claude Managed Agents para tarefas longas. Modelo e versão de API configuráveis, segredos exclusivamente no servidor, limites de tokens e orçamento por empresa, rastreamento de uso sem registrar segredos nem contexto sensível. Definir política de tratamento e retenção dos dados e validar o provedor antes de transmitir dados reais.

### Telefonia
Asterisk ARI + External Media (WebSocket/AudioSocket conforme capacidade instalada) -> reconhecimento de voz streaming -> Claude -> síntese de voz streaming -> chamada. Manter URA e fila atuais como fallback; informar atendimento automatizado; não depender de um serviço de IA para atender ligações. Testar primeiro em ramal isolado; interrupção por fala, latência, silêncio, timeout, desconexão e transferência humana. Não habilitar em troncos de produção sem teste.

### WhatsApp e campanhas
O atendimento assistido gera rascunhos. Campanhas em massa devem usar canal oficial apropriado, com opt-in verificável, modelos exigidos pelo provedor, opt-out, aprovação, limites e auditoria. Não utilizar Wuzapi como mecanismo de disparos indiscriminados. Respeitar preferências e horário de contato. Evitar iniciar protocolo por mera visualização de conversa.

## Próximas entregas verificáveis
1. Paginação e vínculos explícitos de canal; confirmação de identidade e duplicidades.
2. Leads e pipeline com migrações aditivas e testes RLS multiempresa.
3. Tarefas, segmentos, satisfação, painel CRM e automações em modo simulado.
4. Gateway de IA autenticado, gestão de agentes, conhecimento, aprovação e logs; testes com dados fictícios.
5. Atendimento assistido, integração de voz em ramal de teste, campanhas oficiais.
6. Ativação por empresa e por recurso, telemetria, fallback e revisão de segurança.
