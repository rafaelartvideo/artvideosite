# Google Routes + Google Maps + Waze

## Navegação gratuita
Botões em cada operação e parada. A rota completa é dividida em trechos de até três pontos intermediários; verificar sequência no aplicativo. Não envia dados até o clique. Google Maps/Waze não enviam confirmação de chegada ou GPS ao CRM; Traccar permanece independente.

## Ativação do cálculo rodoviário (staging)
1. Criar/selecionar projeto no Google Cloud Console, habilitar faturamento e **Routes API**.
2. Criar chave de servidor restrita à Routes API; restringir IP se houver saída fixa. Não usar chave de navegador nem salvar a chave no Git.
3. Configurar quotas no Google Cloud e alertas de orçamento (alertas não são teto de gastos). Limite inicial do CRM: 20 requisições/empresa/dia UTC, inclusive tentativas externas malsucedidas.
4. Validar os schemas de staging na ordem fleet, jobs, routes, google-routes. Criar migrations definitivas após teste PostgreSQL/RLS; não executar em produção sem validação.
5. Em Supabase Edge Functions Secrets configurar GOOGLE_ROUTES_API_KEY, somente no ambiente autorizado. Implantar logistics-google-routes após o schema.
6. Testar acesso negado de outra organização, rota fechada, operações alteradas, chave ausente, quota e uma rota real com até 10 paradas. Não registrar coordenadas ou chaves em logs.

## Escopo
O cálculo é explícito, sobre uma versão salva; envia somente coordenadas. Mantém ordem planejada, usa DRIVE/TRAFFIC_UNAWARE (sem previsão de trânsito), retorna distância e duração por trecho. Não grava resultados Google nem desenha polilinha Google sobre OSM. Não altera as operações ou o GPS. Exibir atribuição Google Maps junto aos resultados; revisar termos e política de privacidade antes da publicação.
A navegação por links não requer chave, faturamento ou função. Sem chave, o cálculo mostra mensagem de configuração. Para destinos por endereço sem coordenadas, o motorista deve confirmar o resultado no navegador.

Referências oficiais:
- https://developers.google.com/maps/documentation/urls/get-started
- https://developers.google.com/waze/deeplinks
- https://developers.google.com/maps/documentation/routes/compute_route_directions
- https://developers.google.com/maps/documentation/routes/policies
