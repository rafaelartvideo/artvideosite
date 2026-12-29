# Custos, remuneração e planejamento logístico

Guia do que existe no código. Publicação: conferir o histórico de migrations antes de tratar como disponível.

## Onde fica

| Assunto | CRM | Aplicativo |
|---|---|---|
| Remuneração do motorista | Frota → motorista → "Remuneração" (também no cadastro) | — |
| Custos do veículo | Veículo → "Custos operacionais" | — |
| Combustíveis | Mapa de campo → engrenagem ao lado do título → "Preços dos combustíveis" | — |
| Calculadora | Mapa de campo → "Calcular custos" | — |
| Previsto x realizado | Jornada ativa e jornada encerrada → "Custos" | — |
| Relatórios e pagamento | Logística → Métricas → "Custos" e "Remuneração" | — |
| Operação sem OS | Descontinuada: não se cria mais | as antigas seguem no histórico |
| Ganhos | — | Perfil → "Meus ganhos" e "Financeiro" da jornada |

## Banco

- `20261230100000_logistics_manual_operations.sql`: operação manual em `logistics_jobs` e leitura do aplicativo.
- `20261230110000_logistics_costs_and_driver_pay.sql`: permissões, 9 tabelas, funções e o gatilho de fechamento.
- `20261230200000_logistics_company_fuel_and_no_manual.sql`: bloqueia novas operações manuais e usa só o preço de combustível da empresa. Reversão em `rollback-20261230200000.sql`.
- `docs/logistics/rollback-20261230.sql`: a parte 1 desliga sem apagar; a parte 2 apaga dados e exige decisão.

## Regras

- Fórmulas em `src/features/field-tracking/domain/cost-formulas.mjs`; o banco repete as mesmas. O aplicativo não calcula nada.
- A regra de remuneração tem vigência e versões imutáveis. Vale a regra com vigência no início da jornada **e cadastrada até o encerramento**: uma regra salva com data passada durante a jornada aberta vale para ela, mas nunca para jornada já encerrada.
- Combustível: vale somente o preço cadastrado pela empresa. Sem cadastro, o custo fica incompleto e, se houver, entra o valor dos comprovantes de abastecimento da jornada. Não há preço por veículo.
- Preços de combustível e custos de veículo são versões imutáveis, com data e autor dados pelo servidor. Alteração posterior não muda jornada encerrada.
- O consumo usado numa jornada encerrada é o gravado no encerramento, não o cadastro atual do veículo.
- O "custo consolidado por km" **inclui o combustível**: o relatório mostra o combustível à parte e só o restante como "demais custos", sem contar duas vezes.
- Valor previsto (jornada aberta), apurado (aguardando aprovação), aprovado e pago são estados separados.
- Só paga operação concluída. Cada operação é paga uma vez. Cancelada não paga.
- Quilometragem acima de 5.000 km numa jornada é tratada como erro de digitação: não conta para pagamento nem custo. As operações são pagas; o km entra por ajuste, com motivo.
- A apuração roda no encerramento. Falha nela nunca impede o encerramento: fica registrada, aparece em "Custos" e "Remuneração" e tem o botão "Reprocessar", que não duplica.
- Pagamento: gera conta a pagar no Financeiro, que não permite editar nem reprever o valor. Baixa parcial, comprovante, cancelamento e estorno são os do Financeiro.
- O motorista vê só a própria remuneração. Custos calculados por este módulo não vão para o aplicativo.
- Salvar simulação ou plano não cria movimento financeiro.
- Operações manuais antigas não recebem vínculo de OS e não alteram a situação de nenhuma OS. Novas são recusadas pelo banco.
- A rota otimizada salva numa jornada guarda distância, tempo e valor de antes e depois, para comparar com o realizado. Só é guardada quando as duas rotas foram medidas pelas ruas.
- Os relatórios de Métricas usam um filtro único "De/Até" (padrão: últimos 30 dias; máximo de um ano).
- Jornadas encerradas antes das regras não são pagas automaticamente; usar ajuste.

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

- O CRM não tem um filtro de datas global no topo; o filtro "De/Até" vale dentro dos indicadores de logística.
- Quem tem a permissão de ver a auditoria da empresa vê nela os valores de regras e itens, como já ocorre com o Financeiro.
- O detalhe de jornada encerrada no aplicativo já mostrava, antes desta entrega, a estimativa de combustível da jornada.
- "Outro serviço" usa o fluxo de entrega.
- Não há reabertura de jornada no sistema; correção de valor é por ajuste com motivo.
