import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';

import 'support.dart';
import 'dart:io';

Journey journey({required bool started}) => Journey.fromSnapshot('org-1', snapshotJson(started: started));

TrackingIntent intent([String user = 'user-1']) => TrackingIntent(userId: user, organizationId: 'org-1', shiftId: 'shift-1');

void main() {
  group('decideTracking (rastreia somente durante a jornada)', () {
    test('sem jornada ou não iniciada: desligado', () {
      expect(decideTracking(journey: null, serverConfirmed: true, intent: null, userId: 'user-1', finishing: false), TrackingWish.off);
      expect(decideTracking(journey: journey(started: false), serverConfirmed: true, intent: null, userId: 'user-1', finishing: false), TrackingWish.off);
    });

    test('jornada iniciada confirmada pelo servidor: ligado', () {
      expect(decideTracking(journey: journey(started: true), serverConfirmed: true, intent: null, userId: 'user-1', finishing: false), TrackingWish.on);
    });

    test('encerrando: desligado mesmo com jornada iniciada', () {
      expect(decideTracking(journey: journey(started: true), serverConfirmed: true, intent: intent(), userId: 'user-1', finishing: true), TrackingWish.off);
    });

    test('jornada encerrada no servidor com intenção antiga: desliga', () {
      expect(decideTracking(journey: null, serverConfirmed: true, intent: intent(), userId: 'user-1', finishing: false), TrackingWish.off);
    });

    test('sem internet: mantém o que já estava ativo para a mesma conta, nunca liga sozinho', () {
      expect(decideTracking(journey: null, serverConfirmed: false, intent: intent(), userId: 'user-1', finishing: false), TrackingWish.on);
      expect(decideTracking(journey: null, serverConfirmed: false, intent: null, userId: 'user-1', finishing: false), TrackingWish.off);
      expect(decideTracking(journey: null, serverConfirmed: false, intent: intent('outro'), userId: 'user-1', finishing: false), TrackingWish.off);
    });
  });

  group('TrackingController', () {
    late FakeTracker port;
    late FakeSecrets secrets;
    late MemoryLocalStore local;
    late TrackingController tracking;
    late FakeBackend backend;

    setUp(() {
      port = FakeTracker();
      secrets = FakeSecrets();
      backend = FakeBackend();
      local = MemoryLocalStore(Directory.systemTemp);
      tracking = TrackingController(port: port, local: local, secrets: secrets);
    });

    tearDown(() => tracking.dispose());

    Future<void> reconcile(Journey? j, {bool confirmed = true, bool finishing = false}) => tracking.reconcile(
      journey: j,
      serverConfirmed: confirmed,
      userId: 'user-1',
      finishing: finishing,
      verify: backend.verifyTracker,
      enroll: backend.enrollTracker,
    );

    test('não liga fora da jornada', () async {
      await reconcile(journey(started: false));
      expect(port.starts, 0);
      expect(tracking.running, isFalse);
    });

    test('liga ao iniciar, vincula o aparelho e guarda a intenção', () async {
      await reconcile(journey(started: true));
      expect(port.starts, 1);
      expect(port.device, startsWith('UW-'));
      expect(tracking.running, isTrue);
      expect((await tracking.readIntent())?.shiftId, 'shift-1');
    });

    test('não reinicia nem recadastra se já está rastreando', () async {
      await reconcile(journey(started: true));
      await reconcile(journey(started: true));
      expect(port.starts, 1);
      expect(backend.enrolled, 1);
    });

    test('reaproveita a credencial guardada e só gera outra se for inválida', () async {
      await reconcile(journey(started: true));
      port.tracking = false; // o sistema matou o serviço
      await reconcile(journey(started: true));
      expect(backend.enrolled, 1);
      port.tracking = false;
      backend.trackerValid = false;
      await reconcile(journey(started: true));
      expect(backend.enrolled, 2);
    });

    test('para por completo ao encerrar e apaga a intenção', () async {
      await reconcile(journey(started: true));
      await reconcile(null);
      expect(port.tracking, isFalse);
      expect(tracking.running, isFalse);
      expect(await tracking.readIntent(), isNull);
    });

    test('stopAll (sair da conta/cancelar) desliga e limpa', () async {
      await reconcile(journey(started: true));
      await tracking.stopAll();
      expect(port.tracking, isFalse);
      expect(await tracking.readIntent(), isNull);
    });

    test('app reaberto sem internet retoma o rastreamento da jornada ativa', () async {
      await reconcile(journey(started: true));
      port.tracking = false; // aparelho reiniciou
      await reconcile(null, confirmed: false);
      expect(port.tracking, isTrue);
      expect(backend.enrolled, 1);
    });

    test('erro de permissão aparece com orientação e não derruba o app', () async {
      port.startError = platformError('Location permission denied');
      await reconcile(journey(started: true));
      expect(tracking.running, isFalse);
      expect(tracking.error, contains('Permissão de localização'));
    });

    test('teste prévio falha com mensagem clara quando o GPS não responde', () async {
      port.fixOk = false;
      await expectLater(
        tracking.preflight(user: 'user-1', org: 'org-1', shift: 'shift-1', verify: backend.verifyTracker, enroll: backend.enrollTracker),
        throwsA(isA<StateError>()),
      );
      expect(port.starts, 0);
    });
  });
}
