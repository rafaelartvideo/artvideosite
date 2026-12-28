import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

import 'support.dart';

void main() {
  late Directory dir;
  late FakeBackend backend;
  late FakeTracker tracker;
  late FakePermissions permissions;
  late FakeLocation location;
  late FileLocalStore local;
  late FakeSecrets secrets;
  late MotoristaController c;
  final expired = <String>[];

  MotoristaController build() {
    final engine = SyncEngine(store: OutboxStore(local), runner: backend.run);
    return MotoristaController(
      backend: backend,
      local: local,
      engine: engine,
      tracking: TrackingController(port: tracker, local: local, secrets: secrets),
      permissions: permissions,
      location: location,
      photos: FakePhotos(dir),
      labels: LabelCache(Directory('${dir.path}/labels')),
      userId: 'user-1',
      org: 'org-1',
      sessionExpired: (notice) async => expired.add(notice),
    );
  }

  /// Espera o envio em segundo plano terminar (sem depender de um atraso fixo).
  Future<void> settle() async {
    await Future<void>.delayed(const Duration(milliseconds: 30));
    for (var i = 0; i < 100 && (c.engine.draining || c.busy); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 30));
    }
    await Future<void>.delayed(const Duration(milliseconds: 30));
  }

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('motorista_test_');
    local = FileLocalStore(Directory('${dir.path}/store'));
    backend = FakeBackend()..snap = snapshotJson(jobs: [jobJson('j1'), jobJson('j2', address: 'Rua A, 10 - Centro')]);
    tracker = FakeTracker();
    secrets = FakeSecrets();
    permissions = FakePermissions();
    location = FakeLocation();
    c = build();
    await c.start();
  });

  tearDown(() async {
    c.dispose();
    await settle();
    try {
      await dir.delete(recursive: true);
    } on FileSystemException {
      // Windows pode manter a pasta temporária aberta por um instante; o sistema limpa depois.
    }
  });

  Future<void> startJourney() async {
    await c.startJourney();
    await settle();
  }

  test('abre na lista de jornadas sem rastrear antes de iniciar', () async {
    expect(c.loaded, isTrue);
    expect(c.journey?.started, isFalse);
    expect(tracker.starts, 0);
    expect(tracker.tracking, isFalse);
  });

  test('iniciar a jornada liga o rastreamento (e só então)', () async {
    await startJourney();
    expect(backend.begun, 1);
    expect(c.journey?.started, isTrue);
    expect(tracker.tracking, isTrue);
    expect(c.tracking.running, isTrue);
  });

  test('sem permissão de localização a jornada não inicia e explica o motivo', () async {
    permissions.report = const PermissionReport(
      serviceEnabled: true,
      location: false,
      background: false,
      notifications: true,
      batteryUnrestricted: true,
    );
    await c.startJourney();
    expect(backend.begun, 0);
    expect(c.message, contains('localização'));
    expect(tracker.tracking, isFalse);
  });

  test('GPS desligado impede o início', () async {
    permissions.report = const PermissionReport(
      serviceEnabled: false,
      location: true,
      background: true,
      notifications: true,
      batteryUnrestricted: true,
    );
    await c.startJourney();
    expect(backend.begun, 0);
    expect(c.message, contains('GPS'));
  });

  test('não inicia sem internet', () async {
    backend.offline = true;
    await c.refresh();
    await c.startJourney();
    expect(backend.begun, 0);
    expect(c.message, contains('internet'));
  });

  test('deslocamento: grupo no mesmo endereço prepara todas as operações', () async {
    await startJourney();
    for (final stop in c.journey!.stops.toList()) { await c.startDisplacement(stop); }
    await settle();
    expect(backend.ran.where((r) => r.startsWith('displacement')).length, 2);
    expect(c.journey!.stops.every((s) => s.displacementAt != null), isTrue);
    expect(c.pendingCount, 0);
  });

  test('confirmação não exige deslocamento, mas exige ao menos uma foto', () async {
    await startJourney();
    await c.confirmOperations([StopConfirmation(c.journey!.stops.first, recipient: 'Maria')], []);
    expect(c.message, contains('foto'));
    c.clearMessage();
    final photo = await c.capturePhoto();
    await c.confirmOperations([StopConfirmation(c.journey!.stops.first, recipient: 'Maria')], [photo!]);
    await settle();
    expect(c.journey!.stops.first.status, 'collected');
    expect(backend.ran.where((r) => r.startsWith('displacement')), isEmpty);
  });

  test('entrega com pagamento no ato exige a foto do comprovante', () async {
    backend.snap = snapshotJson(jobs: [jobJson('d1', kind: 'delivery', extra: {'collect_payment': true})]);
    await c.refresh();
    await startJourney();
    final photo = await c.capturePhoto();
    await c.confirmOperations([StopConfirmation(c.journey!.stops.single, recipient: 'Maria')], [photo!]);
    expect(c.message, contains('comprovante'));
    c.clearMessage();
    final receipt = await c.capturePhoto();
    await c.confirmOperations([StopConfirmation(c.journey!.stops.single, recipient: 'Maria')], [photo], paymentPhoto: receipt);
    await settle();
    expect(c.journey!.stops.single.status, 'delivered');
  });

  test('coleta completa: foto guardada, enviada e sem duplicar', () async {
    await startJourney();
    final stop = c.journey!.stops.first;
    await c.startDisplacement(stop);
    await settle();
    final photo = await c.capturePhoto();
    expect(photo, isNotNull);
    await c.confirmOperations([StopConfirmation(c.journey!.stops.first, recipient: 'Maria')], [photo!]);
    await settle();
    expect(backend.ran.where((r) => r.startsWith('confirm')).length, 1);
    expect(c.journey!.stops.first.status, 'collected');
    expect(backend.ran, contains('syncEvidence:j1'));
    await c.drainOutbox();
    expect(backend.ran.where((r) => r.startsWith('confirm')).length, 1);
  });

  test('entrega direta: deslocamento, comprovante e conclusão sem etapa de chegada', () async {
    backend.snap = snapshotJson(jobs: [jobJson('d1', kind: 'delivery')]);
    await c.refresh();
    await startJourney();
    await c.startDisplacement(c.journey!.stops.single);
    await settle();
    expect(stepFor(c.journey!.stops.single, journeyStarted: true), StopStep.confirmOperation);
    final photo = await c.capturePhoto();
    await c.confirmOperations([StopConfirmation(c.journey!.stops.single, recipient: 'Maria')], [photo!]);
    await settle();
    expect(c.journey!.stops.single.status, 'delivered');
    expect(backend.ran.where((r) => r.startsWith('arrive')), isEmpty);
    expect(backend.ran.where((r) => r.startsWith('confirm')).length, 1);
  });

  test('vídeo de evidência é aceito e guardado com extensão de vídeo', () async {
    backend.snap = snapshotJson(jobs: [jobJson('d1', kind: 'delivery')]);
    await c.refresh();
    await startJourney();
    await c.startDisplacement(c.journey!.stops.single);
    await settle();
    final video = await c.captureVideo();
    expect(video, endsWith('.mp4'));
    await c.confirmOperations([StopConfirmation(c.journey!.stops.single, recipient: 'Maria')], [video!]);
    await settle();
    expect(c.journey!.stops.single.status, 'delivered');
    expect(backend.ran.where((r) => r.startsWith('confirm')).length, 1);
  });

  test('offline: confirmações ficam pendentes, aparecem na tela e sincronizam uma única vez', () async {
    await startJourney();
    backend.offline = true;
    final stop = c.journey!.stops.first;
    await c.startDisplacement(stop);
    await settle();
    expect(c.pendingCount, 1);
    expect(c.journey!.stops.first.displacementAt, isNotNull);
    expect(c.journey!.stops.first.pendingSync, isTrue);
    expect(stepFor(c.journey!.stops.first, journeyStarted: true), StopStep.confirmOperation);

    final photo = await c.capturePhoto();
    await c.confirmOperations([StopConfirmation(c.journey!.stops.first, recipient: 'Maria')], [photo!]);
    await settle();
    expect(c.pendingCount, 2);
    expect(File(photo).existsSync(), isFalse); // temporária removida; a cópia fica na fila

    backend.offline = false;
    await c.drainOutbox();
    await c.drainOutbox();
    expect(c.pendingCount, 0);
    expect(backend.ran.where((r) => r.startsWith('displacement')).length, 1);
    expect(backend.ran.where((r) => r.startsWith('confirm')).length, 1);
  });

  test('a fila sobrevive ao app ser fechado (novo controlador, mesma conta)', () async {
    await startJourney();
    backend.offline = true;
    await c.startDisplacement(c.journey!.stops.first);
    await settle();
    expect(c.pendingCount, 1);
    c.dispose();

    c = build();
    await c.start();
    expect(c.pendingCount, 1);
    expect(c.journey?.stops.first.displacementAt, isNotNull);
    backend.offline = false;
    await c.drainOutbox();
    expect(c.pendingCount, 0);
  });

  test('encerrar com registros pendentes é recusado e o rastreamento continua', () async {
    await startJourney();
    backend.offline = true;
    await c.startDisplacement(c.journey!.stops.first);
    await settle();
    backend.offline = false;
    backend.runError = const PostgrestException(message: 'rejeitado', code: 'P0001');
    await c.finishJourney('');
    expect(backend.finished, 0);
    expect(tracker.tracking, isTrue);
  });

  test('encerrar com coleta ainda sem recebimento é recusado', () async {
    await startJourney();
    await c.finishJourney('');
    expect(backend.finished, 0);
    expect(c.message, isNotEmpty);
    expect(tracker.tracking, isTrue);
  });

  test('ao encerrar a jornada o rastreamento para por completo', () async {
    backend.snap = snapshotJson(jobs: [jobJson('j1', status: 'received')]);
    await startJourney();
    expect(tracker.tracking, isTrue);
    await c.finishJourney('ok');
    expect(backend.finished, 1);
    expect(tracker.tracking, isFalse);
    expect(await c.tracking.readIntent(), isNull);
    expect(c.journey, isNull);
  });

  test('encerrar o módulo desliga o rastreamento e apaga os dados de clientes em cache', () async {
    await startJourney();
    expect(await local.read('snapshot_user-1_org-1'), isNotNull);
    await c.shutdown();
    expect(tracker.tracking, isFalse);
    expect(c.loaded, isFalse);
    expect(await local.read('snapshot_user-1_org-1'), isNull);
  });

  test('resposta que chega depois de encerrar o módulo não grava dados do cliente', () async {
    await startJourney();
    backend.snapshotGate = Completer<void>();
    final pending = c.refresh();
    await settle();
    await c.shutdown();
    backend.snapshotGate!.complete();
    await pending;
    await settle();
    expect(await local.read('snapshot_user-1_org-1'), isNull);
    expect(c.journey, isNull);
  });

  test('encerrar o módulo funciona mesmo ocupado e sem rede', () async {
    await startJourney();
    backend.offline = true;
    c.busy = true;
    await c.shutdown();
    expect(tracker.tracking, isFalse);
    expect(await local.read('snapshot_user-1_org-1'), isNull);
  });

  test('encerrar o módulo preserva registros ainda não enviados', () async {
    await startJourney();
    backend.offline = true;
    await c.startDisplacement(c.journey!.stops.first);
    await settle();
    await c.shutdown();
    expect(await local.read('outbox_user-1'), isNotNull);
  });

  test('troca de empresa e saída ficam bloqueadas/avisam enquanto há jornada ou registros pendentes', () async {
    expect(c.switchBlocker, isNull);
    expect(c.logoutWarning, isNull);
    await startJourney();
    expect(c.switchBlocker, contains('jornada'));
    expect(c.logoutWarning, contains('rastreamento'));
  });

  test('com jornada em andamento a atualização só avisa e não mexe na jornada nem no GPS', () async {
    expect(c.updateNotice, isNull);
    await startJourney();
    expect(c.updateNotice, contains('brevemente'));
    await c.prepareForUpdate();
    expect(tracker.tracking, isTrue);
    expect(backend.begun, 1);
    expect(c.journey?.started, isTrue);
  });

  test('sessão recusada pelo servidor é repassada à sessão central', () async {
    await startJourney();
    backend.runError = const AuthException('jwt expired', statusCode: '401');
    await c.startDisplacement(c.journey!.stops.first);
    await settle();
    expect(expired, isNotEmpty);
  });

  test('sem internet na abertura usa os dados guardados e não derruba o rastreamento', () async {
    await startJourney();
    c.dispose();
    tracker.tracking = false; // aparelho reiniciou
    backend.offline = true;
    c = build();
    await c.start();
    expect(c.loaded, isTrue);
    expect(c.online, isFalse);
    expect(c.journey?.started, isTrue);
    expect(tracker.tracking, isTrue);
  });

  test('entrega de equipamento não liberado não pode ser iniciada', () async {
    backend.snap = snapshotJson(jobs: [jobJson('d1', kind: 'delivery', released: false)]);
    await c.refresh();
    await startJourney();
    await c.startDisplacement(c.journey!.stops.single);
    await settle();
    expect(backend.ran, isEmpty);
    expect(c.journey!.stops.single.status, 'assigned');
  });

  test('despesa offline fica guardada e é enviada depois', () async {
    await startJourney();
    backend.offline = true;
    await c.addExpense(category: 'toll', amount: 12.5, description: 'Pedágio');
    await settle();
    expect(c.pendingCount, 1);
    backend.offline = false;
    await c.drainOutbox();
    expect(c.pendingCount, 0);
  });

  test('registro recusado pelo servidor vai para a lista de falhas, sem repetir', () async {
    await startJourney();
    backend.runError = const PostgrestException(message: 'Regra de negócio', code: 'P0001');
    await c.startDisplacement(c.journey!.stops.first);
    await settle();
    expect(c.failedOps.length, 1);
    expect(c.pendingCount, 0);
    expect(c.journey!.stops.first.status, 'assigned');
    await c.discardFailed(c.failedOps.first.id);
    expect(c.failedOps, isEmpty);
  });
}
