# Proposta: remuneração do motorista (não implementada)

Situação em 28/12/2026. **Nada disto está no banco.** O arquivo fica fora de `supabase/migrations` de propósito, para
que nenhuma publicação de banco o aplique. Só vira migration com a regra de remuneração definida e autorização.

## O que existe hoje

- Não há valor, comissão ou regra de pagamento de motorista por jornada, coleta ou entrega.
- `collect_payment` é o pagamento do **cliente** na entrega; não é ganho do motorista.
- O aplicativo mostra "Ganhos: Não configurado".

## O que já funciona sem estrutura nova

| Dado | Origem |
|---|---|
| Despesas e litros | `logistics_expenses` (registradas pelo motorista) |
| Consumo do veículo | `logistics_vehicles.urban_kml` / `gnv_urban_kmm3` |
| Distância percorrida | GPS da jornada ou hodômetro |
| Custo estimado de combustível | `logistics_closed_detail` (último preço de abastecimento registrado) |

Na jornada aberta não há distância nem preço confiável, então o custo estimado só aparece depois do encerramento.

## Decisões necessárias antes de modelar

1. Base de cálculo: por jornada, por coleta/entrega concluída, por km, diária ou combinação.
2. Quando o valor deixa de ser previsto e passa a confirmado (encerramento, conferência da gestão).
3. Quem vê e quem altera (permissão própria, separada do financeiro da empresa).
4. Se há reembolso de despesas e como ele entra no saldo.

## Estrutura sugerida

- Regra por empresa (e exceção por motorista), com vigência; alterar a regra não muda jornadas já encerradas.
- Valor por jornada gravado no encerramento, com a regra usada (previsto → confirmado pela gestão).
- RLS sem acesso direto; o motorista lê apenas os próprios valores por RPC.
- Sem lançamento financeiro automático e sem pagamento.
