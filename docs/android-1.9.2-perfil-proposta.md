# Perfil do motorista no aplicativo 1.9.2: acesso no banco

Aprovado pelo responsável em 28/12/2026. O SQL que vale é a migration `supabase/migrations/*_driver_app_profile.sql`;
o desfazer está em [`android-1.9.2-perfil-rollback.sql`](android-1.9.2-perfil-rollback.sql).

## Por que foi necessário

As regras de acesso (RLS) só deixavam o motorista ler as paradas da jornada aberta. Somar as últimas jornadas no
aparelho daria um número errado.

## O que o motorista passa a ver

| Dado | Regra |
|---|---|
| Entregas e coletas concluídas | todas as jornadas do próprio motorista, na empresa escolhida |
| Cargo e tempo de atividade | do próprio cadastro |
| Foto | só a própria, por URL assinada de curta duração |
| Veículo e foto do veículo | o da jornada aberta; sem jornada, o veículo próprio ativo |
| Número de série | equipamentos das paradas da jornada aberta |

Placa, documentos e comprovantes dos veículos continuam restritos à gestão. Veículo da empresa usado em jornada
encerrada não aparece: pode já estar com outra pessoa. Valores financeiros não entram.

Coleta conta como concluída quando o motorista coleta (`collected` ou `received`). O relatório do CRM conta só as
recebidas na assistência (`received`), então os números podem diferir por um tempo.
