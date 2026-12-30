import 'package:motorista_union/modules/motorista/domain/journey.dart';

typedef JourneyNotice = ({String title, String body});

/// Mudanças feitas pela gestão entre duas leituras do servidor. Cada mudança aparece uma vez,
/// porque a comparação é sempre com a última leitura.
List<JourneyNotice> journeyChanges(Journey? before, Journey? after) {
  if (after == null) {
    return before == null
        ? const []
        : [(title: 'Jornada encerrada', body: 'A sua jornada foi encerrada ou cancelada pela gestão.')];
  }
  if (before == null || before.id != after.id) {
    final count = after.activeStops.length;
    return [(title: 'Nova jornada', body: '$count ${count == 1 ? 'operação' : 'operações'} para você.')];
  }
  final previous = {for (final s in before.activeStops) s.id: s};
  final current = {for (final s in after.activeStops) s.id: s};
  return [
    for (final stop in current.values)
      if (!previous.containsKey(stop.id))
        (
          title: stop.isService
              ? 'Novo serviço'
              : stop.isPickup
              ? 'Nova coleta'
              : 'Nova entrega',
          body: stop.address,
        )
      else if (previous[stop.id]!.windowStart != stop.windowStart || previous[stop.id]!.windowEnd != stop.windowEnd)
        (title: 'Horário alterado', body: stop.address),
    for (final stop in previous.values)
      if (!current.containsKey(stop.id)) (title: 'Operação cancelada', body: stop.address),
  ];
}
