import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';

import 'harness.dart';
import 'support.dart';

Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 100));

/// Atualizar o aplicativo encerra o processo: o que vale depois é só o que ficou no aparelho.
/// Cada teste cria um segundo controlador sobre o mesmo armazenamento, como o app reaberto.
void main() {
  late Directory dir;
  late Harness h;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('atualizacao_test_');
    h = Harness(dir)..backend.snap = snapshotJson(jobs: [jobJson('j1')]);
  });

  tearDown(() async {
    try {
      await dir.delete(recursive: true);
    } on FileSystemException {
      // Windows pode manter a pasta aberta por um instante
    }
  });

  for (final serviceAlive in [true, false]) {
    test('reaberto com o serviço de GPS ${serviceAlive ? 'religado pelo Android' : 'parado'}: '
        'mesma jornada, mesmo rastreador e fila enviada uma única vez', () async {
      final before = await h.build();
      await before.startJourney();
      await settle();
      final enrolled = h.backend.enrolled;
      final device = h.tracker.device;

      h.backend.offline = true;
      final photo = await before.capturePhoto();
      expect(await before.addExpense(category: 'toll', amount: 12.5, description: 'Pedágio'), isNull);
      await before.startDisplacement(before.journey!.stops.first);
      expect(await before.confirmOperations([StopConfirmation(before.journey!.stops.first, recipient: 'Maria')], [photo!]), isNull);
      await settle();
      await before.prepareForUpdate();
      final pending = [for (final op in before.engine.ops) op.id];
      expect(pending, hasLength(3));
      before.dispose();

      h.tracker.tracking = serviceAlive;
      final starts = h.tracker.starts;
      final updates = h.tracker.updates;
      final after = await h.build();
      await settle();

      expect(after.journey?.started, isTrue);
      expect([for (final op in after.engine.ops) op.id], pending);
      expect(File(after.engine.ops.last.evidencePaths.single).existsSync(), isTrue);
      expect(after.tracking.running, isTrue);
      expect(h.backend.enrolled, enrolled, reason: 'nenhum rastreador novo');
      expect(h.tracker.device, device);
      if (serviceAlive) {
        // Reaplicar a configuração recria os componentes do SDK e religa o serviço.
        expect(h.tracker.updates, updates + 1);
      } else {
        expect(h.tracker.starts, starts + 1);
      }

      h.backend.offline = false;
      await after.retrySync();
      await settle();
      expect(after.engine.pending, isEmpty);
      expect(h.backend.ran.where((r) => r.startsWith('displacement')), hasLength(1));
      expect(h.backend.ran.where((r) => r.startsWith('confirm')), hasLength(1));
      expect(h.backend.ran.where((r) => r.startsWith('expense')), hasLength(1));
      expect(h.backend.begun, 1);
      after.dispose();
      await settle();
    });
  }
}
