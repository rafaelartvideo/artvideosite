# Custos, remuneração e planejamento logístico

Guia do que existe no código. Publicação: conferir o histórico de migrations antes de tratar como disponível.

## Onde fica

| Assunto | CRM | Aplicativo |
|---|---|---|
| Remuneração do motorista | Frota → motorista → "Remuneração" (também no cadastro) | — |
| Custos do veículo | Veículo → "Custos operacionais" | — |
| Combustíveis | Mapa de campo → Configurações → "Combustíveis e custos" | — |
| Calculadora | Mapa de campo → "Calcular custos" | — |
| Previsto x realizado | Jornada ativa e jornada encerrada → "Custos" | — |
| Relatórios e pagamento | Logística → Métricas → "Custos" e "Remuneração" | — |
| Operação sem OS | "Operação manual" | aparece na jornada |
| Ganhos | — | Perfil → "Meus ganhos" e "Financeiro" da jornada |

## Banco

- `20261230100000_logistics_manual_operations.sql`: operação manual em `logistics_jobs` e leitura do aplicativo.
- `20261230110000_logistics_costs_and_driver_pay.sql`: permissões, 7 tabelas, funções e o gatilho de fechamento.
- `docs/logistics/rollback-20261230.sql`: a parte 1 desliga sem apagar; a parte 2 apaga dados e exige decisão.

## Regras

- Fórmulas em `src/features/field-tracking/domain/cost-formulas.mjs`; o banco repete as mesmas. O aplicativo não calcula nada.
- A regra de remuneração tem vigência e versões imutáveis. Vale a regra vigente no início da jornada; mudança não é retroativa.
- Valor previsto (jornada aberta), apurado (aguardando aprovação), aprovado e pago são estados separados.
- Só paga operação concluída. Cada operação é paga uma vez. Cancelada não paga.
- A apuração roda no encerramento e pode ser repetida em "Apurar"; falha nela nunca impede o encerramento.
- Pagamento: gera conta a pagar no Financeiro. Baixa parcial, comprovante e estorno são os do Financeiro.
- O motorista vê só a própria remuneração. Custos da empresa nunca vão para o aplicativo.
- Salvar simulação ou plano não cria movimento financeiro.

## Permissões novas

`field_tracking.pay.view`, `.pay.edit`, `.pay.approve`, `.costs.view`, `.costs.edit`. O gatilho já existente de permissões concede permissões novas aos cargos Gestor das empresas elegíveis.

## Roteirização

A camada `routeOptimizer.ts` isola o provedor. Hoje: openrouteservice/VROOM já integrado, sem contratação.

| Opção | Observação (pesquisa de 12/2026; limites e preços podem mudar) |
|---|---|
| [openrouteservice](https://openrouteservice.org/plans/) | Plano gratuito com limite diário e por minuto ([restrições](https://openrouteservice.org/restrictions/)). Cota de otimização e termos comerciais precisam de confirmação. |
| [Google Route Optimization](https://developers.google.com/maps/documentation/route-optimization/usage-and-billing) | Cobra por envio otimizado; preço não confirmado. Exige faturamento. |
| [GraphHopper](https://docs.graphhopper.com/openapi/section/plans-and-rate-limits) | Gratuito só para uso não comercial ([preços](https://www.graphhopper.com/pricing/)). |
| OSRM + VROOM próprios | Exige nova VPS; o servidor público de demonstração não serve para uso comercial. |

A ordenação automática depende de `ORS_API_KEY` e de `ORS_LOGISTICS_ENABLED=true` na função `logistics-heigit` (aprovação LGPD, decisão do responsável). Sem isso, o planejamento é manual e a tela informa. Distância em linha reta nunca é usada como distância por estrada.

## Limitações

- Os relatórios usam seletor de período próprio; o CRM não tem filtro global de datas nessa área.
- O modo "custo consolidado por km" não inclui combustível.
- "Outro serviço" usa o fluxo de entrega.
- Não há reabertura de jornada no sistema; correção de valor é por ajuste com motivo.
- A economia da otimização aparece no planejamento e não é guardada no histórico.
