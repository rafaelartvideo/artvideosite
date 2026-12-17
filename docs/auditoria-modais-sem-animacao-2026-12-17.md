# Auditoria de animações de modais do CRM — 17/12/2026

Escopo: animações de abertura, fechamento, minimização, restauração, redimensionamento e mudança de etapa. Não se trata de remover toda animação de controles ou de páginas.

| Origem encontrada | Ação |
| --- | --- |
| AdminDialog, preparação de dados | Removida interpolação via Web Animations API (320 ms). |
| AdminDialog, transitionKey | Removida interpolação de tamanho entre etapas (260 ms) e observador dedicado. Props antigas aceitas por compatibilidade, sem efeito. |
| DialogContent e overlay Radix | CRM sem fade, zoom ou transição; primitiva em site público mantém comportamento anterior. |
| AdminDialogManager | Dock minimizado sem animação de entrada. |
| AlertDialog, Sheet, Drawer, diálogos customizados | CSS sem animação/transição na superfície e no overlay durante sessão administrativa, inclusive portais. |
| Financeiro: contas a receber/pagar/canceladas, extratos, recibos, movimentações | Herdam AdminDialog instantâneo; preservados preparação, ações, permissões e regras de negócio. |
| Financeiro: categorias e formas de pagamento | Removidas transições CSS de altura/largura (300 ms). |
| Financeiro: motivo de cancelamento e correção de parcelas | Removida expansão/fade de campos condicionais (200 ms). |
| OS: pré-OS, descarte/devolução, configurações, orçamentos, detalhes | AdminDialog instantâneo; removidas animações de entrada das etapas de geração de link da pré-OS. |
| Atendimento, configurações WhatsApp, PABX, logística, estoque, cadastros, fiscal, PDV, vendas, auditoria e impressão | Herdam a mudança global, sem ajustes individuais de cada chamada. |
| Painéis internos com classes animate-in/animate-out | Bloqueadas as animações de entrada/saída dentro dos modais administrativos. |

Preservados: spinner, skeleton, indicadores de progresso e chamadas, cores de hover, microfeedback de controles, visualização/zoom de imagens, arraste, foco, bloqueio de scroll, dimensões de cada etapa e animações de páginas ou do site público.

Validação: regressões de contrato e build. A inspeção foi feita no código e nas primitivas compartilhadas; a verificação visual em produção de cada fluxo não foi executada.
