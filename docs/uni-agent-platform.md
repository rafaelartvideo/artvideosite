# Uni — agente técnico oficial da Union World

## Distribuição

O Uni é um agente independente, distribuído pela Union. Chave de módulo `uni`, permissão `uni.use`. Não depende de contratar a IA de redação. A Union administra a concessão e orçamento; cada empresa autoriza seus funcionários. Nenhuma empresa foi habilitada automaticamente.

## Implementado na branch

- Ferramentas > Uni: página dedicada com conversa temporária, câmera, galeria, nova conversa e modo avançado.
- Atalho contextual na OS e no Painel do Técnico. Sem chamada de IA na abertura: o usuário inicia a consulta.
- Mascote 3D procedural WebGL, animado pelo estado de carregamento, com fallback e pausa fora da tela/aba oculta.
- Ação autenticada `uni_chat` em `union-ai-text`. Licença, associação e permissões efetivas verificadas; cliente com RLS para OS comum e RPC de atribuição existente para técnico. Contexto minimizado; não envia cadastro de cliente, CPF, endereço ou número de série. Fotos somente por seleção explícita.
- Terra padrão e Sol avançado (dependente da licença). Luna continua nas operações de redação atuais. Preços standard por milhão de tokens consultados em 16/12/2026: Terra US$1/5, Sol US$2/10 (entrada/saída). Reserva conservadora antes da chamada; cobranças calculadas pelos tokens retornados. Respostas de status incerto ficam reservadas para conciliação.
- Testes de contrato e simulação da chamada à OpenAI, integrados a `npm run test:ci`.

## Banco — ainda não aplicado

O SQL candidato em `docs/uni/sql/01-agent-foundation.candidate.sql` prepara catálogo, permissão, ledger isolado, índices, RLS e funções internas de reserva/finalização. Mantém o módulo inativo. **Não é uma migração aplicada nem uma instrução para executar em produção.** Promover a uma migração gerada pelo Supabase CLI somente após ensaio PostgreSQL isolado. Validar concorrência, estados de erro, reconciliação de reservas antigas, limites e integração com planos e quotas comerciais. O uso do chat permanece indisponível enquanto a estrutura não existir e a Union não o liberar.

## Pendências antes do merge

- Validar migração e concessão pelo catálogo/planos, configuração de créditos pela Union, conciliação, política de preços e relatório de uso do Uni por empresa e funcionário.
- Histórico persistente com retenção, exclusão e RLS por empresa/usuário; recuperar somente mensagens autorizadas. Hoje o histórico está apenas na sessão do componente.
- Memória de reparos confirmados, busca por categoria/marca/modelo/chassi/código da peça e documentos autorizados. Base global sem OS privadas; memórias de empresa segregadas. Pesquisa de manuais com fonte explícita.
- Voz com consentimento, controle de custos e opção de desativar; anexos da OS sob seleção e autorização; análise visual com resolução validada.
- Mascote final com identidade visual e GLB autoral, poses e sincronização de voz. O WebGL atual é um protótipo tridimensional original, não um render final.
- Validação em navegador desktop e celular, testes em homologação com técnicos, simulação de bloqueios entre empresas e smoke test real da API após autorização de consumo.

Fontes: https://developers.openai.com/api/docs/pricing e https://developers.openai.com/api/docs/models/gpt-6.1-terra.
