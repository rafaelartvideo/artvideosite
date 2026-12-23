import 'package:motorista_union/modules/motorista/domain/stop.dart';

/// Próximo passo possível para uma operação. Regra única usada pela tela e pelos testes.
enum StopStep {
  /// A jornada ainda não foi iniciada.
  waitingJourneyStart,

  /// Entrega de equipamento que a assistência ainda não liberou.
  notReleased,

  /// Registra o deslocamento (e o carregamento na entrega) antes da operação.
  startDisplacement,

  /// Confirmação única de coleta/entrega com evidência.
  confirmOperation,

  /// Coletado; aguarda o recebimento pela assistência (fora do controle do motorista).
  awaitingReception,

  done,
  cancelled,
}

StopStep stepFor(Stop stop, {required bool journeyStarted}) {
  if (stop.isCancelled) return StopStep.cancelled;
  if (stop.closed) return StopStep.done;
  if (stop.status == 'collected') return StopStep.awaitingReception;
  if (!journeyStarted) return StopStep.waitingJourneyStart;
  if (!stop.isPickup && !stop.released) return StopStep.notReleased;
  switch (stop.status) {
    case 'assigned':
      return stop.isPickup && stop.displacementAt != null ? StopStep.confirmOperation : StopStep.startDisplacement;
    case 'loaded':
      return stop.displacementAt != null ? StopStep.confirmOperation : StopStep.startDisplacement;
    case 'arrived':
      return StopStep.confirmOperation;
    default:
      return StopStep.waitingJourneyStart;
  }
}

/// O deslocamento precede a coleta ou entrega; não é necessária confirmação de chegada.
bool canStartDisplacement(Stop stop, {required bool journeyStarted}) {
  if (!journeyStarted || stop.isCancelled || stop.displacementAt != null) return false;
  if (!stop.isPickup && !stop.released) return false;
  return stop.status == 'assigned' || (!stop.isPickup && stop.status == 'loaded');
}

/// A jornada só encerra quando todas as operações terminaram de ponta a ponta.
bool canFinishJourney(List<Stop> stops) => stops.every((s) => s.closed);

/// Quantas operações o motorista já cumpriu, entre as não canceladas.
({int done, int total}) progressOf(List<Stop> stops) {
  final active = stops.where((s) => !s.isCancelled).toList();
  return (done: active.where((s) => s.driverDone).length, total: active.length);
}
