import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/app/routing/module_catalog.dart';
import 'package:motorista_union/app/shell/app.dart';
import 'package:motorista_union/app/shell/startup_splash.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/modules/app_module.dart';
import 'package:motorista_union/core/modules/module_manager.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/organization/organization_branding.dart';
import 'package:motorista_union/core/storage/app_preferences.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/core/updates/update_manifest.dart';
import 'package:motorista_union/core/updates/update_ports.dart';
import 'package:motorista_union/modules/motorista/motorista_module.dart';

import 'core_support.dart';
import 'support.dart';

class _NoUpdates implements ManifestSource {
  UpdateManifest? manifest;
  @override
  Future<UpdateManifest?> fetch() async => manifest;
}

class _NoDownloads implements ApkDownloader {
  @override
  Future<void> download({
    required Uri url,
    required File target,
    required void Function(int received, int total) onProgress,
    required CancelToken cancel,
    int? expectedSize,
  }) async {}
}

class _NoInstaller implements ApkInstaller {
  @override
  Future<bool> canInstall() async => true;
  @override
  Future<void> openInstallSettings() async {}
  @override
  Future<ApkInspection?> inspect(String path) async => null;
  @override
  Future<void> install(String path) async {}
}

void main() {
  late Directory dir;
  late FileLocalStore local;
  late FakeAuthBackend backend;
  late List<String> log;
  late List<FakeModuleRuntime> created;
  late AppPreferences prefs;

  ({SessionController session, ModuleManager manager, AppServices services}) wire(ModuleRegistry registry) {
    final session = SessionController(backend: backend, local: local, registry: registry, prefs: prefs);
    final manager = ModuleManager(session: session, registry: registry, local: local);
    final updates = UpdateController(
      source: _NoUpdates(),
      downloader: _NoDownloads(),
      installer: _NoInstaller(),
      local: local,
      directory: Directory('${dir.path}/updates'),
      installedBuild: 1,
      installedVersion: '1.0.0',
      notice: manager.updateNotice,
      beforeInstall: manager.prepareForUpdate,
    );
    final branding = OrganizationBranding(local: local);
    return (
      session: session,
      manager: manager,
      services: AppServices(session: session, manager: manager, prefs: prefs, updates: updates, branding: branding),
    );
  }

  Future<void> settle() async {
    for (var i = 0; i < 5; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
  }

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('modules_test_');
    local = FileLocalStore(Directory('${dir.path}/store'));
    log = [];
    created = [];
    backend = FakeAuthBackend()..log = log;
    prefs = AppPreferences(local);
  });

  tearDown(() async {
    try {
      await dir.delete(recursive: true);
    } on FileSystemException {
      // Windows pode manter a pasta aberta por um instante
    }
  });

  group('registro', () {
    ModuleRegistry catalog() => buildModuleRegistry(
      motorista: MotoristaDependencies(
        backend: FakeBackend(),
        trackerPort: FakeTracker.new,
        secrets: FakeSecrets(),
        permissions: FakePermissions(),
        location: FakeLocation(),
        photos: FakePhotos(Directory.systemTemp),
        labelsDirectory: Directory.systemTemp,
      ),
    );

    test('o catálogo tem os nove módulos e só o Motorista está implementado', () {
      final registry = catalog();
      expect(registry.modules.map((m) => m.id), [
        'motorista',
        'tecnico',
        'atendimentos',
        'ordens_servico',
        'estoque',
        'vendas',
        'financeiro',
        'gestao',
        'agenda',
      ]);
      expect(registry.implemented.map((m) => m.id), ['motorista']);
      for (final m in registry.modules.where((m) => m.id != 'motorista')) {
        expect(m.state, ModuleState.planned, reason: m.id);
        expect(m.implemented, isFalse, reason: m.id);
        expect(m.create, isNull, reason: m.id);
      }
    });

    test('módulo implementado declara identificador, nome, ícone, rota e exigências', () {
      final registry = catalog();
      for (final m in registry.implemented) {
        expect(m.id, isNotEmpty);
        expect(m.name, isNotEmpty);
        expect(m.initialRoute, startsWith('/'));
        expect(m.requiredPermissions.isNotEmpty || m.requiredOrgModules.isNotEmpty, isTrue, reason: '${m.id} sem exigência de acesso');
      }
      final motorista = registry.byId('motorista')!;
      expect(motorista.requiredOrgModules, {'field_tracking'});
      expect(motorista.requiredPermissions, {'field_tracking.share'});
      expect(motorista.background, isTrue);
      expect(registry.byRoute('/motorista'), same(motorista));
    });

    test('identificadores repetidos são recusados', () {
      expect(() => ModuleRegistry([fakeModule('a', log), fakeModule('a', log)]), throwsArgumentError);
    });
  });

  group('gerenciador', () {
    ModuleRegistry registry({List<AppModule> extra = const []}) => ModuleRegistry([
      fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking', background: true, created: created),
      ...extra,
    ]);

    test('módulo de segundo plano nasce no login e morre ao sair, antes da saída no servidor', () async {
      final w = wire(registry());
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      expect(created, hasLength(1));
      expect(created.single.started, isTrue);
      log.clear();
      await w.session.logout();
      expect(log, ['motorista.shutdown', 'backend.logout', 'unlisten']);
      expect(w.manager.activeModuleIds, isEmpty);
    });

    test('módulo comum só é criado quando aberto, e uma única vez', () async {
      backend.defaultAccess = accessJson(permissions: const ['field_tracking.share', 'orders.view'], modules: const ['field_tracking', 'orders']);
      final w = wire(registry(extra: [fakeModule('tecnico', log, permission: 'orders.view', orgModule: 'orders', created: created)]));
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      expect(created.map((r) => r.name), ['motorista']);
      final a = w.manager.runtimeFor('tecnico');
      final b = w.manager.runtimeFor('tecnico');
      expect(a, isNotNull);
      expect(identical(a, b), isTrue);
      expect(created.map((r) => r.name), ['motorista', 'tecnico']);
    });

    test('módulo sem permissão não é criado nem por rota direta', () async {
      final w = wire(registry(extra: [fakeModule('financeiro', log, permission: 'finance.view', created: created)]));
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      expect(w.manager.runtimeFor('financeiro'), isNull);
      expect(created.map((r) => r.name), ['motorista']);
    });

    test('troca de empresa descarta o módulo da anterior e cria outro para a nova', () async {
      backend.defaultAccess = accessJson(organizations: [
        {'organization_id': 'org-1', 'organization_name': 'Empresa Um'},
        {'organization_id': 'org-2', 'organization_name': 'Empresa Dois'},
      ]);
      backend.byOrg['org-2'] = accessJson(org: 'org-2', orgName: 'Empresa Dois', organizations: [
        {'organization_id': 'org-1', 'organization_name': 'Empresa Um'},
        {'organization_id': 'org-2', 'organization_name': 'Empresa Dois'},
      ]);
      final w = wire(registry());
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      await w.session.switchOrganization('org-2');
      await settle();
      expect(created, hasLength(2));
      expect(created.first.shut, isTrue);
      expect(created.last.shut, isFalse);
      expect(created.last.started, isTrue);
    });

    test('jornada em andamento impede a troca de empresa (o módulo informa o motivo)', () async {
      backend.defaultAccess = accessJson(organizations: [
        {'organization_id': 'org-1', 'organization_name': 'Empresa Um'},
        {'organization_id': 'org-2', 'organization_name': 'Empresa Dois'},
      ]);
      final w = wire(ModuleRegistry([
        fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking', background: true, created: created, blocker: 'Encerre a jornada.'),
      ]));
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      expect(await w.session.switchOrganization('org-2'), 'Encerre a jornada.');
      expect(created.single.shut, isFalse);
    });

    test('aviso de saída junta o que cada módulo ativo perde', () async {
      final w = wire(ModuleRegistry([
        fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking', background: true, created: created, warning: 'Há uma jornada em andamento.'),
      ]));
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      expect(w.session.logoutWarning?.call(), 'Há uma jornada em andamento.');
    });

    test('permissão retirada durante o uso encerra só aquele módulo', () async {
      backend.defaultAccess = accessJson(permissions: const ['field_tracking.share', 'orders.view'], modules: const ['field_tracking', 'orders']);
      final w = wire(registry(extra: [fakeModule('tecnico', log, permission: 'orders.view', orgModule: 'orders', created: created)]));
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      w.manager.runtimeFor('tecnico');
      backend.defaultAccess = accessJson(); // sem orders.view
      await w.session.refresh(background: true);
      await settle();
      expect(created.firstWhere((r) => r.name == 'tecnico').shut, isTrue);
      expect(created.firstWhere((r) => r.name == 'motorista').shut, isFalse);
    });

    test('módulo com trabalho em andamento só avisa e grava antes de instalar', () async {
      final w = wire(registry());
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      expect(w.manager.updateNotice(), isNull);
      created.firstWhere((r) => r.name == 'motorista').notice = 'O rastreamento pode parar por instantes.';
      expect(w.services.updates.installNotice, contains('rastreamento'));
      await w.services.updates.beforeInstall!();
      expect(log, contains('motorista.prepare'));
    });

    test('aplicativo em segundo plano avisa os módulos ativos', () async {
      final w = wire(registry());
      await w.session.start();
      await w.session.login('joao', 'ok');
      await settle();
      w.manager.setForeground(false);
      expect(created.single.foreground, isFalse);
    });
  });

  group('navegação', () {
    Future<void> open(WidgetTester tester, AppServices services, ModuleRegistry registry) async {
      // A abertura animada tem teste próprio; aqui ela é a versão estática (reduzir animações).
      tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
      addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
      await tester.pumpWidget(UnionWorldApp(services: services, registry: registry));
      await tester.pump();
      await tester.runAsync(() => services.session.start());
      await tester.runAsync(() => services.session.login('joao', 'ok'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
    }

    testWidgets('a abertura do Union World cobre o aplicativo só no início e depois some', (tester) async {
      final registry = ModuleRegistry([fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking')]);
      final w = wire(registry);
      await tester.pumpWidget(UnionWorldApp(services: w.services, registry: registry));
      expect(find.byType(StartupSplash), findsOneWidget);
      await tester.runAsync(() => w.session.start());
      await tester.pump(const Duration(milliseconds: 1400));
      await tester.pumpAndSettle();
      expect(find.byType(StartupSplash), findsNothing);
      expect(find.text('Entrar'), findsOneWidget);
      // Voltar à tela de login não repete a abertura.
      await tester.runAsync(() => w.session.login('joao', 'ok'));
      await tester.runAsync(() => w.session.logout());
      await tester.pumpAndSettle();
      expect(find.byType(StartupSplash), findsNothing);
    });

    testWidgets('um único módulo abre direto, sem menu', (tester) async {
      final registry = ModuleRegistry([fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking', background: true)]);
      final w = wire(registry);
      await open(tester, w.services, registry);
      expect(find.text('Tela motorista'), findsOneWidget);
      expect(find.text('Descrição motorista'), findsNothing);
      await tester.runAsync(() => w.session.logout());
      await tester.pump();
    });

    testWidgets('versão nova encontrada antes da sessão: o aviso aparece sozinho depois da carga', (tester) async {
      final registry = ModuleRegistry([fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking', background: true)]);
      final w = wire(registry);
      final release = {
        'version': '9.0.0',
        'build': 900,
        'published_at': '2026-12-28T12:00:00Z',
        'url': 'https://github.com/$releaseRepository/releases/download/$releaseTag/app.apk',
        'sha256': 'a' * 64,
        'size': 10,
        'changes': ['Novidade'],
      };
      final source = w.services.updates.source as _NoUpdates;
      source.manifest = UpdateManifest.parse({...release, 'schema': 2, 'history': [release]});
      await tester.runAsync(w.services.updates.check);
      await open(tester, w.services, registry);
      await tester.pumpAndSettle();
      expect(find.text('Nova versão disponível'), findsOneWidget);
      await tester.tap(find.text('Mais tarde'));
      await tester.pumpAndSettle();
      expect(find.text('Nova versão disponível'), findsNothing);
      await tester.runAsync(() => w.session.logout());
      await tester.pumpAndSettle();
      expect(find.text('Nova versão disponível'), findsNothing);
    });

    testWidgets('vários módulos mostram só os autorizados e abrem pela rota', (tester) async {
      backend.defaultAccess = accessJson(permissions: const ['field_tracking.share', 'orders.view'], modules: const ['field_tracking', 'orders']);
      final registry = ModuleRegistry([
        fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking', background: true),
        fakeModule('tecnico', log, permission: 'orders.view', orgModule: 'orders'),
        fakeModule('financeiro', log, permission: 'finance.view', orgModule: 'finance'),
        plannedModule(id: 'estoque', name: 'Estoque', icon: Icons.inventory_2_outlined),
      ]);
      final w = wire(registry);
      await open(tester, w.services, registry);
      expect(find.text('Módulo motorista'), findsOneWidget);
      expect(find.text('Módulo tecnico'), findsOneWidget);
      expect(find.text('Módulo financeiro'), findsNothing);
      expect(find.text('Estoque'), findsNothing);
      await tester.tap(find.text('Módulo tecnico'));
      await tester.pumpAndSettle();
      expect(find.text('Tela tecnico'), findsOneWidget);
      await tester.runAsync(() => w.session.logout());
      await tester.pumpAndSettle();
      expect(find.text('Tela tecnico'), findsNothing);
      expect(find.text('Entrar'), findsOneWidget);
    });

    testWidgets('sem nenhum módulo liberado explica o motivo e não abre nada', (tester) async {
      backend.defaultAccess = accessJson(permissions: const []);
      final registry = ModuleRegistry([fakeModule('motorista', log, permission: 'field_tracking.share', orgModule: 'field_tracking')]);
      final w = wire(registry);
      await open(tester, w.services, registry);
      expect(find.text('Acesso indisponível'), findsOneWidget);
      expect(find.text('Tela motorista'), findsNothing);
    });
  });
}
