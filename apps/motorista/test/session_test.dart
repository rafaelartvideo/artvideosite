import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart' show Icons;
import 'package:motorista_union/core/modules/app_module.dart';
import 'package:motorista_union/core/auth/access.dart';
import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/storage/app_preferences.dart';
import 'package:motorista_union/core/storage/local_store.dart';

import 'core_support.dart';

void main() {
  late Directory dir;
  late FileLocalStore local;
  late FakeAuthBackend backend;
  late List<String> log;
  late AppPreferences prefs;
  late StreamController<bool> net;

  SessionController build(ModuleRegistry registry) {
    final s = SessionController(backend: backend, local: local, registry: registry, prefs: prefs, connectivity: net.stream);
    s.teardown = () async => log.add('teardown');
    return s;
  }

  ModuleRegistry motorista({Future<bool> Function()? linked}) => ModuleRegistry([
    fakeModule(
      'motorista',
      log,
      permission: 'field_tracking.share',
      orgModule: 'field_tracking',
      background: true,
      verify: (access) async => (await (linked?.call() ?? Future.value(true)))
          ? const ModuleVerdict.allowed()
          : const ModuleVerdict.denied('Motorista não vinculado a esta empresa.'),
    ),
  ]);

  Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 40));

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('session_test_');
    local = FileLocalStore(Directory('${dir.path}/store'));
    log = [];
    backend = FakeAuthBackend()..log = log;
    prefs = AppPreferences(local);
    net = StreamController<bool>.broadcast();
  });

  tearDown(() async {
    try {
      await dir.delete(recursive: true);
    } on FileSystemException {
      // Windows pode manter a pasta aberta por um instante
    }
  });

  group('entrada', () {
    test('sem sessão salva abre a tela de login', () async {
      final s = build(motorista());
      await s.start();
      expect(s.phase, SessionPhase.signedOut);
    });

    test('login único libera o módulo do usuário e persiste a escolha', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.ready);
      expect(s.modules.map((m) => m.id), ['motorista']);
      expect(s.organizationName, 'Empresa Um');
      expect(backend.listening, isTrue);
    });

    test('login recusado mostra o motivo e continua na tela de login', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'errada');
      expect(s.phase, SessionPhase.signedOut);
      expect(s.message, contains('inválidos'));
    });

    test('usuário e senha vazios não chegam ao servidor', () async {
      final s = build(motorista());
      await s.start();
      await s.login(' ', '');
      expect(s.message, contains('Informe'));
      expect(backend.uid, isNull);
    });

    test('sessão salva abre direto e carrega o acesso', () async {
      backend.uid = 'user-1';
      final s = build(motorista());
      await s.start();
      expect(s.phase, SessionPhase.ready);
    });
  });

  group('permissões e módulos', () {
    test('sem a permissão individual o módulo não aparece (cargo não basta)', () async {
      backend.defaultAccess = accessJson(permissions: const ['orders.view']);
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.blocked);
      expect(s.modules, isEmpty);
      expect(s.blockedMessage, contains('permissão'));
    });

    test('módulo não habilitado para a empresa não aparece', () async {
      backend.defaultAccess = accessJson(modules: const ['orders']);
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.blocked);
      expect(s.blockedMessage, contains('não está habilitado'));
    });

    test('motorista não vinculado à empresa (verificação no servidor) é bloqueado', () async {
      final s = build(motorista(linked: () async => false));
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.blocked);
      expect(s.blockedMessage, 'Motorista não vinculado a esta empresa.');
    });

    test('funcionário inativo não entra', () async {
      backend.defaultAccess = accessJson(active: false);
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.blocked);
    });

    test('vários módulos: cada um aparece só se permitido', () async {
      backend.defaultAccess = accessJson(permissions: const ['field_tracking.share', 'orders.view'], modules: const ['field_tracking', 'orders']);
      final registry = ModuleRegistry([
        fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking'),
        fakeModule('tecnico', log, permission: 'orders.view', orgModule: 'orders'),
        fakeModule('financeiro', log, permission: 'finance.view', orgModule: 'finance'),
      ]);
      final s = build(registry);
      await s.start();
      await s.login('joao', 'ok');
      expect(s.modules.map((m) => m.id), ['motorista', 'tecnico']);
    });

    test('módulo planejado nunca aparece, mesmo com todas as permissões', () async {
      backend.defaultAccess = accessJson(permissions: const ['x'], modules: const ['x']);
      final registry = ModuleRegistry([plannedModule(id: 'estoque', name: 'Estoque', icon: Icons.apps)]);
      final s = build(registry);
      await s.start();
      await s.login('joao', 'ok');
      expect(s.modules, isEmpty);
      expect(s.phase, SessionPhase.blocked);
    });
  });

  group('horário de acesso e termos', () {
    test('fora do horário bloqueia e interrompe os módulos', () async {
      backend.defaultAccess = accessJson(allowed: false);
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.blocked);
      expect(s.blockedMessage, contains('horário'));
      expect(log, contains('teardown'));
    });

    test('termos pendentes pedem aceite e depois liberam', () async {
      backend.defaultAccess = accessJson(terms: [
        {'id': 't1', 'version': 1, 'title': 'Termo'},
      ]);
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.phase, SessionPhase.terms);
      await s.acceptTerm();
      expect(s.phase, SessionPhase.ready);
    });

    test('AccessWindow mede o fim do intervalo pelo relógio do servidor', () {
      final w = AccessWindow.fromJson({
        'allowed': true,
        'restricted': true,
        'server_now': '2026-12-22T12:00:00Z',
        'next_end_at': '2026-12-22T12:30:00Z',
      });
      expect(w.untilEnd(), const Duration(minutes: 30));
      expect(AccessWindow.fromJson({'allowed': true, 'restricted': false}).untilEnd(), isNull);
      expect(AccessWindow.fromJson({'allowed': false}).untilEnd(), isNull);
    });
  });

  group('atualização durante a sessão', () {
    test('permissão retirada pelo gestor derruba o módulo na próxima verificação', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      log.clear();
      backend.defaultAccess = accessJson(permissions: const []);
      await s.refresh(background: true);
      expect(s.phase, SessionPhase.blocked);
      expect(s.modules, isEmpty);
      expect(log, contains('teardown'));
    });

    test('sinal em tempo real do gestor dispara nova consulta', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      final before = backend.loads;
      backend.defaultAccess = accessJson(allowed: false);
      backend.signalAccessChange();
      await Future<void>.delayed(const Duration(milliseconds: 1300));
      expect(backend.loads, greaterThan(before));
      expect(s.phase, SessionPhase.blocked);
    });

    test('voltar ao aplicativo reconsulta o acesso (com intervalo mínimo)', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      final before = backend.loads;
      s.setForeground(true); // logo após carregar: não repete
      await settle();
      expect(backend.loads, before);
    });

    test('falha de rede na verificação periódica mantém o que já estava liberado', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      backend.offline = true;
      await s.refresh(background: true);
      expect(s.phase, SessionPhase.ready);
      expect(s.modules, hasLength(1));
      expect(s.online, isFalse);
    });

    test('token recusado pelo servidor encerra a sessão e limpa o acesso guardado', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      backend.accessError = authError();
      await s.refresh(background: true);
      expect(s.phase, SessionPhase.signedOut);
      expect(s.message, contains('expirada'));
      expect(await local.read('access_user-1'), isNull);
    });
  });

  group('sem internet', () {
    test('com acesso guardado abre os módulos já liberados', () async {
      final online = build(motorista());
      await online.start();
      await online.login('joao', 'ok');
      online.dispose();
      backend.offline = true;
      final s = build(motorista());
      await s.start();
      expect(s.phase, SessionPhase.ready);
      expect(s.modules.map((m) => m.id), ['motorista']);
      expect(s.online, isFalse);
    });

    test('sem acesso guardado explica que precisa de internet na primeira vez', () async {
      backend.uid = 'user-1';
      backend.offline = true;
      final s = build(motorista());
      await s.start();
      expect(s.phase, SessionPhase.blocked);
      expect(s.blockedMessage, contains('Sem conexão'));
    });
  });

  group('empresa', () {
    setUp(() {
      backend.defaultAccess = accessJson(organizations: [
        {'organization_id': 'org-1', 'organization_name': 'Empresa Um'},
        {'organization_id': 'org-2', 'organization_name': 'Empresa Dois'},
      ]);
      backend.byOrg['org-2'] = accessJson(
        org: 'org-2',
        orgName: 'Empresa Dois',
        organizations: [
          {'organization_id': 'org-1', 'organization_name': 'Empresa Um'},
          {'organization_id': 'org-2', 'organization_name': 'Empresa Dois'},
        ],
      );
    });

    test('troca de empresa encerra os módulos antes de carregar a nova e lembra a escolha', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(s.canChooseOrganization, isTrue);
      log.clear();
      final reason = await s.switchOrganization('org-2');
      expect(reason, isNull);
      expect(log.first, 'teardown');
      expect(s.organizationName, 'Empresa Dois');
      expect(backend.requestedOrgs.last, 'org-2');
      expect(prefs.organizationFor('user-1'), 'org-2');
    });

    test('troca é recusada com jornada em andamento, sem encerrar nada', () async {
      final s = build(motorista());
      s.switchBlocker = () => 'Encerre a jornada em andamento antes de trocar de empresa.';
      await s.start();
      await s.login('joao', 'ok');
      log.clear();
      final reason = await s.switchOrganization('org-2');
      expect(reason, contains('jornada'));
      expect(log, isNot(contains('teardown')));
      expect(s.organizationName, 'Empresa Um');
    });

    test('empresa que o usuário não possui é recusada', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      expect(await s.switchOrganization('org-9'), contains('não tem acesso'));
    });

    test('a empresa escolhida é usada na próxima abertura do aplicativo', () async {
      var s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      await s.switchOrganization('org-2');
      s.dispose();
      prefs = AppPreferences(local);
      s = build(motorista());
      await s.start();
      expect(backend.requestedOrgs.last, 'org-2');
      expect(s.organizationName, 'Empresa Dois');
    });
  });

  group('saída', () {
    test('sair encerra os módulos antes de sair do servidor e apaga o acesso guardado', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      log.clear();
      await s.logout();
      expect(log, ['teardown', 'backend.logout', 'unlisten']);
      expect(s.phase, SessionPhase.signedOut);
      expect(s.access, isNull);
      expect(s.modules, isEmpty);
      expect(await local.read('access_user-1'), isNull);
      expect(prefs.organizationFor('user-1'), isNull);
    });

    test('sair funciona sem rede e com a saída do servidor falhando', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      backend.offline = true;
      backend.failLogout = true;
      await s.logout();
      expect(s.phase, SessionPhase.signedOut);
      expect(log, contains('teardown'));
    });

    test('sessão recusada em um módulo encerra tudo com aviso', () async {
      final s = build(motorista());
      var entered = 0;
      var deviceForgotten = 0;
      s.onEnter = () => entered++;
      s.beforeLogout = () async => deviceForgotten++;
      await s.start();
      await s.login('joao', 'ok');
      await s.expire('Sessão expirada. Entre novamente.');
      expect(entered, 1);
      expect(deviceForgotten, 1, reason: 'sessão expirada também desliga os avisos do aparelho');
      expect(s.phase, SessionPhase.signedOut);
      expect(s.message, contains('expirada'));
    });

    test('perda da sessão detectada pelo Supabase encerra a sessão', () async {
      final s = build(motorista());
      await s.start();
      await s.login('joao', 'ok');
      backend.uid = null;
      backend.auth.add(false);
      await settle();
      expect(s.phase, SessionPhase.signedOut);
    });
  });
}
