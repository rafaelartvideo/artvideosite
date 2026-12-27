import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';

import 'support.dart';

Stop stop(String id, {String kind = 'pickup', String status = 'assigned', bool released = true, String address = 'Rua A, 10', Map<String, dynamic>? extra}) =>
    Stop.fromJson(jobJson(id, kind: kind, status: status, released: released, address: address, extra: extra));

PendingOp op(String id, OpKind kind, String job, {OpState state = OpState.pending, DateTime? at, Map<String, dynamic>? payload}) => PendingOp(
  id: id,
  kind: kind,
  userId: 'u',
  organizationId: 'o',
  createdAt: at ?? DateTime.utc(2026, 12, 22, 12),
  jobId: job,
  payload: payload,
  state: state,
);

void main() {
  group('passos da operação (confirmação única)', () {
    test('nada acontece antes de iniciar a jornada', () {
      expect(stepFor(stop('a'), journeyStarted: false), StopStep.waitingJourneyStart);
      expect(canStartDisplacement(stop('a'), journeyStarted: false), isFalse);
    });

    test('coleta: confirmação direta com evidência', () {
      expect(stepFor(stop('a'), journeyStarted: true), StopStep.confirmOperation);
      expect(stepFor(stop('a', status: 'arrived'), journeyStarted: true), StopStep.confirmOperation);
      expect(stepFor(stop('a', status: 'collected'), journeyStarted: true), StopStep.awaitingReception);
      expect(stepFor(stop('a', status: 'received'), journeyStarted: true), StopStep.done);
    });

    test('entrega: confirmação direta, sem carregamento nem chegada', () {
      for (final status in ['assigned', 'loaded', 'arrived']) {
        expect(stepFor(stop('d', kind: 'delivery', status: status), journeyStarted: true), StopStep.confirmOperation);
      }
      expect(stepFor(stop('d', kind: 'delivery', status: 'delivered'), journeyStarted: true), StopStep.done);
    });

    test('pagamento na entrega vem do servidor', () {
      expect(stop('d', kind: 'delivery').collectPayment, isFalse);
      expect(stop('d', kind: 'delivery', extra: {'collect_payment': true}).collectPayment, isTrue);
    });

    test('entrega de equipamento não liberado fica bloqueada', () {
      final blocked = stop('d', kind: 'delivery', released: false);
      expect(stepFor(blocked, journeyStarted: true), StopStep.notReleased);
      expect(canStartDisplacement(blocked, journeyStarted: true), isFalse);
      expect(blocked.statusText(journeyStarted: true), 'Aguardando liberação');
    });

    test('jornada iniciada nunca mostra "Aguardando início"', () {
      expect(stop('d', kind: 'delivery').statusText(journeyStarted: false), 'Aguardando início');
      expect(stop('d', kind: 'delivery').statusText(journeyStarted: true), 'Aguardando entrega');
      expect(stop('c').statusText(journeyStarted: true), 'Aguardando coleta');
    });

    test('coleta nunca depende de liberação', () {
      expect(stepFor(stop('c', released: false), journeyStarted: true), StopStep.confirmOperation);
    });

    test('cancelada não tem ação', () {
      expect(stepFor(stop('x', status: 'cancelled'), journeyStarted: true), StopStep.cancelled);
    });

    test('só encerra a jornada com tudo concluído de ponta a ponta', () {
      expect(canFinishJourney([stop('a', status: 'collected')]), isFalse); // falta o recebimento
      expect(canFinishJourney([stop('a', status: 'received'), stop('b', kind: 'delivery', status: 'delivered')]), isTrue);
      expect(canFinishJourney([stop('a', status: 'received'), stop('b', status: 'cancelled')]), isTrue);
    });

    test('progresso ignora canceladas', () {
      final p = progressOf([stop('a', status: 'collected'), stop('b'), stop('c', status: 'cancelled')]);
      expect((p.done, p.total), (1, 2));
    });
  });

  group('agrupamento por endereço', () {
    test('equipamentos no mesmo endereço formam uma parada, na ordem da rota', () {
      final stops = orderStops(
        [stop('a', address: 'Rua das Flores, 100'), stop('b', address: 'Av. Brasil, 5'), stop('c', address: 'rua das flores 100')],
        {'stops': [{'id': 'c'}, {'id': 'a'}, {'id': 'b'}]},
      );
      final groups = groupStops(stops);
      expect(groups.length, 2);
      expect(groups.first.stops.map((s) => s.id), ['c', 'a']);
      expect(groups.first.equipmentCount, 2);
      expect(groups.last.stops.single.id, 'b');
    });

    test('canceladas ficam de fora e acentos não separam endereços', () {
      final groups = groupStops([
        stop('a', address: 'Rua São João, 1'),
        stop('b', address: 'rua sao joao 1'),
        stop('c', address: 'Rua São João, 1', status: 'cancelled'),
      ]);
      expect(groups.length, 1);
      expect(groups.single.stops.length, 2);
    });

    test('endereços diferentes não são misturados e sem endereço fica isolado', () {
      final groups = groupStops([stop('a', address: 'Rua A, 1'), stop('b', address: 'Rua A, 2'), stop('c', address: ''), stop('d', address: '')]);
      expect(groups.length, 4);
    });

    test('sem rota, ordena pela janela de horário', () {
      final early = stop('a', extra: {'window_start': '2026-12-22T09:00:00Z'});
      final late = stop('b', extra: {'window_start': '2026-12-22T15:00:00Z'});
      expect(orderStops([late, early], {}).map((s) => s.id), ['a', 'b']);
    });
  });

  group('jornada a partir do snapshot', () {
    test('conta paradas, equipamentos e andamento', () {
      final journey = Journey.fromSnapshot(
        'org',
        snapshotJson(started: true, jobs: [jobJson('a', status: 'collected'), jobJson('b'), jobJson('c', status: 'cancelled')]),
      );
      expect(journey.started, isTrue);
      expect(journey.equipmentCount, 2);
      expect(journey.progress.done, 1);
      expect(journey.usesTraccarClient, isTrue);
      expect(journeyStatusLabel(journey), 'Em andamento');
    });

    test('jornada não iniciada aguarda início', () {
      expect(journeyStatusLabel(Journey.fromSnapshot('o', snapshotJson())), 'Aguardando início');
    });
  });

  group('fila de envio', () {
    test('executa na ordem e bloqueia as seguintes da mesma parada quando há falha', () {
      final ops = [
        op('1', OpKind.arrive, 'j1', state: OpState.failed),
        op('2', OpKind.confirm, 'j1'),
        op('3', OpKind.arrive, 'j2'),
      ];
      expect(nextRunnable(ops)?.id, '3');
      expect(nextRunnable([ops[1]])?.id, '2');
      expect(nextRunnable([ops[0], ops[1]]), isNull);
    });

    test('evidência na OS não fica bloqueada por falha da parada', () {
      final ops = [op('1', OpKind.confirm, 'j1', state: OpState.failed), op('2', OpKind.syncEvidence, 'j1')];
      expect(nextRunnable(ops)?.id, '2');
    });

    test('a tela reflete a confirmação local ainda não enviada', () {
      final journey = Journey.fromSnapshot('o', snapshotJson(started: true, jobs: [jobJson('a'), jobJson('d', kind: 'delivery')]));
      final applied = applyPending(journey, [
        op('1', OpKind.arrive, 'a', payload: {'at': '2026-12-22T12:05:00Z'}),
        op('2', OpKind.displacement, 'd'),
      ]);
      final a = applied.stops.firstWhere((s) => s.id == 'a');
      final d = applied.stops.firstWhere((s) => s.id == 'd');
      expect(a.status, 'arrived');
      expect(a.pendingSync, isTrue);
      expect(d.status, 'loaded');
    });

    test('não regride o estado quando o servidor já está à frente (sem duplicar efeito)', () {
      final journey = Journey.fromSnapshot('o', snapshotJson(started: true, jobs: [jobJson('a', status: 'collected')]));
      final applied = applyPending(journey, [op('1', OpKind.arrive, 'a')]);
      expect(applied.stops.single.status, 'collected');
    });

    test('operação recusada não é aplicada na tela', () {
      final journey = Journey.fromSnapshot('o', snapshotJson(started: true));
      final applied = applyPending(journey, [op('1', OpKind.arrive, 'j1', state: OpState.failed)]);
      expect(applied.stops.single.status, 'assigned');
    });

    test('serialização preserva a chave de idempotência', () {
      final original = op('abc', OpKind.confirm, 'j1', payload: {'photos': ['a.jpg']});
      final copy = PendingOp.fromJson(original.toJson());
      expect(copy.id, 'abc');
      expect(copy.kind, OpKind.confirm);
      expect(copy.photoPaths, ['a.jpg']);
    });
  });
}
