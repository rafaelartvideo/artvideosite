import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:motorista_union/core/network/connection.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'harness.dart';
import 'support.dart';

void main() {
  group('tipo da falha', () {
    test('sem rota até a internet, servidor indisponível e demora são diferentes', () {
      expect(linkProblemOf(const SocketException('Failed host lookup: x.supabase.co')), LinkProblem.noInternet);
      expect(linkProblemOf(http.ClientException('SocketException: Network is unreachable')), LinkProblem.noInternet);
      expect(linkProblemOf(const SocketException('Connection refused')), LinkProblem.server);
      expect(linkProblemOf(TimeoutException('lento')), LinkProblem.timeout);
      expect(linkProblemOf(const PostgrestException(message: 'Bad gateway', code: '502')), LinkProblem.server);
      expect(linkProblemOf(const StorageException('x', statusCode: '503')), LinkProblem.server);
    });

    test('recusa do servidor, sessão e erro do aplicativo não viram "sem internet"', () {
      expect(linkProblemOf(const PostgrestException(message: 'sem permissão', code: '42501')), isNull);
      expect(linkProblemOf(const AuthException('jwt expired', statusCode: '401')), isNull);
      expect(linkProblemOf(const FormatException('resposta inesperada')), isNull);
      expect(linkProblemOf(StateError('regra')), isNull);
    });

    test('renovação da sessão sem rede não desloga', () {
      expect(classifyError(AuthRetryableFetchException(message: 'ClientException')), ErrorClass.network);
    });
  });

  group('monitor', () {
    testWidgets('tenta de novo com espera crescente e para ao voltar', (tester) async {
      var tries = 0;
      late final ConnectionMonitor monitor;
      var up = false;
      monitor = ConnectionMonitor(
        retry: () async {
          tries++;
          up ? monitor.succeeded() : monitor.failed(LinkProblem.server);
        },
      );
      monitor.failed(LinkProblem.server);
      expect(monitor.scheduled, const Duration(seconds: 2));
      await tester.pump(const Duration(seconds: 2));
      expect(tries, 1);
      expect(monitor.scheduled, const Duration(seconds: 4));
      await tester.pump(const Duration(seconds: 3));
      expect(tries, 1);
      up = true;
      await tester.pump(const Duration(seconds: 1));
      expect(tries, 2);
      expect(monitor.reachable, isTrue);
      expect(monitor.scheduled, isNull);
      monitor.dispose();
    });

    testWidgets('em segundo plano não agenda; ao voltar tenta na hora', (tester) async {
      var tries = 0;
      final monitor = ConnectionMonitor(retry: () async => tries++);
      monitor.setForeground(false);
      monitor.failed(LinkProblem.timeout);
      expect(monitor.scheduled, isNull);
      await tester.pump(const Duration(minutes: 5));
      expect(tries, 0);
      monitor.setForeground(true);
      expect(tries, 1);
      monitor.dispose();
    });

    test('rede desligada é "sem internet"; qualquer mudança para ligada reavalia', () {
      var tries = 0;
      final monitor = ConnectionMonitor(retry: () async => tries++);
      monitor.networkChanged(false);
      expect(monitor.problem, LinkProblem.noInternet);
      monitor.networkChanged(true);
      // Troca de Wi-Fi para dados móveis: continua ligada e também reavalia.
      monitor.networkChanged(true);
      expect(tries, 2);
      monitor.succeeded();
      expect(monitor.reachable, isTrue);
      monitor.dispose();
    });

    test('indicador: falta de internet, falha, envio, pendência e sincronizado', () {
      SyncState state({LinkProblem? problem, bool failed = false, bool sending = false, int pending = 0, int rejected = 0}) =>
          syncStateOf(problem: problem, loadFailed: failed, sending: sending, pending: pending, rejected: rejected);
      expect(state(), SyncState.synced);
      expect(state(pending: 2), SyncState.pending);
      expect(state(pending: 2, sending: true), SyncState.syncing);
      expect(state(problem: LinkProblem.noInternet, pending: 2), SyncState.noInternet);
      expect(state(problem: LinkProblem.server), SyncState.failure);
      expect(state(failed: true), SyncState.failure);
      expect(state(rejected: 1), SyncState.failure);
    });
  });

  group('aplicativo', () {
    late Directory dir;
    late Harness h;

    setUp(() {
      dir = Directory.systemTemp.createTempSync('conexao_test_');
      h = Harness(dir);
      h.backend.snap = snapshotJson(started: true);
    });

    tearDown(() {
      try {
        dir.deleteSync(recursive: true);
      } on FileSystemException {
        // Windows pode segurar a pasta por um instante.
      }
    });

    test('uma falha passageira não prende o aplicativo em "sem internet"', () async {
      final c = await h.build();
      h.backend.offline = true;
      await c.refresh();
      expect(c.online, isFalse);
      h.backend.offline = false;
      // Nenhum aviso de rede do sistema: a própria atualização descobre que voltou.
      await c.refresh();
      expect(c.online, isTrue);
      expect(c.syncState, SyncState.synced);
      c.dispose();
    });

    test('volta do segundo plano e troca de rede recuperam sozinhas', () async {
      final network = StreamController<bool>();
      final c = await h.build(connectivity: network.stream);
      h.backend.offline = true;
      await c.refresh();
      h.backend.offline = false;
      c.setForeground(false);
      c.setForeground(true);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(c.online, isTrue);

      network.add(false);
      await Future<void>.delayed(Duration.zero);
      expect(c.syncState, SyncState.noInternet);
      network.add(true);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(c.online, isTrue);
      c.dispose();
      await network.close();
    });

    test('erro que não é de comunicação aparece como falha, não como falta de internet', () async {
      final c = await h.build();
      h.backend.snapshotError = const FormatException('inesperado');
      await c.refresh();
      expect(c.online, isTrue);
      expect(c.syncState, SyncState.failure);
      h.backend.snapshotError = null;
      await c.retrySync();
      expect(c.syncState, SyncState.synced);
      c.dispose();
    });
  });
}
