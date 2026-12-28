import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show PostgrestException;
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_changes.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';

import 'support.dart';

const _denied = PermissionReport(
  serviceEnabled: true,
  location: false,
  background: false,
  notifications: false,
  batteryUnrestricted: false,
);

void main() {
  late Directory dir;
  late FakeBackend backend;
  late FakeTracker tracker;
  late FakePermissions permissions;
  late FakeLocation location;
  late FakeNotifier notifier;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('gps_test_');
    backend = FakeBackend()..snap = snapshotJson(jobs: [jobJson('j1')]);
    tracker = FakeTracker();
    permissions = FakePermissions();
    location = FakeLocation();
    notifier = FakeNotifier();
  });

  tearDown(() {
    try {
      dir.deleteSync(recursive: true);
    } on FileSystemException {
      // Windows pode segurar a pasta por um instante.
    }
  });

  Future<MotoristaController> build() async {
    final local = MemoryLocalStore(dir);
    final c = MotoristaController(
      backend: backend,
      local: local,
      engine: SyncEngine(store: OutboxStore(local), runner: backend.run),
      tracking: TrackingController(port: tracker, local: local, secrets: FakeSecrets()),
      permissions: permissions,
      location: location,
      photos: FakePhotos(dir),
      labels: LabelCache(Directory('${dir.path}/labels')),
      userId: 'user-1',
      org: 'org-1',
      notifier: notifier,
      sessionExpired: (_) async {},
    );
    await c.start();
    return c;
  }

  group('início da jornada', () {
    test('sem rastreador externo: envia a posição atual e só então liga o GPS', () async {
      final c = await build();
      expect(tracker.starts, 0);
      await c.startJourney();
      expect(backend.startedAt?.latitude, location.fix!.latitude);
      expect(backend.enrolled, 1);
      expect(tracker.starts, 1);
      expect(tracker.fixes, greaterThan(0));
      expect(c.startPhase, StartPhase.idle);
      expect(c.message, 'Jornada iniciada.');
      c.dispose();
    });

    test('sem posição atual mostra o motivo real e não inicia', () async {
      location.freshError = 'Precisão do GPS insuficiente (±400 m). Vá para um local aberto e tente novamente.';
      final c = await build();
      await c.startJourney();
      expect(backend.begun, 0);
      expect(c.message, contains('Precisão do GPS insuficiente'));
      expect(c.journey!.started, isFalse);
      expect(c.busy, isFalse);
      c.dispose();
    });

    test('resposta perdida: a jornada iniciada no servidor é recuperada', () async {
      backend.startResponseLost = true;
      final c = await build();
      await c.startJourney();
      expect(c.journey!.started, isTrue);
      expect(tracker.tracking, isTrue);
      expect(c.message, 'Jornada iniciada.');
      c.dispose();
    });

    test('toques repetidos iniciam uma única vez', () async {
      final c = await build();
      await Future.wait([c.startJourney(), c.startJourney()]);
      expect(backend.begun, 1);
      c.dispose();
    });

    test('jornada cancelada pela gestão devolve a mensagem do servidor', () async {
      backend.startError = const PostgrestException(message: 'Jornada cancelada pela gestão.', code: '23514');
      final c = await build();
      await c.startJourney();
      expect(c.message, 'Jornada cancelada pela gestão.');
      expect(tracker.starts, 0);
      c.dispose();
    });

    test('parâmetros da empresa chegam ao rastreador e o diagnóstico vai só com jornada ativa', () async {
      backend.settings = {'moving_interval_s': 5, 'stationary_interval_s': 120};
      final c = await build();
      expect(backend.statuses, isEmpty);
      await c.startJourney();
      expect(tracker.settings!.movingIntervalSeconds, 5);
      expect(tracker.settings!.stationaryIntervalSeconds, 120);
      expect(backend.statuses, isNotEmpty);
      expect(backend.statuses.last['tracking_running'], isTrue);
      c.dispose();
    });

    test('cancelamento pela gestão desliga o GPS e avisa em segundo plano', () async {
      final c = await build();
      await c.startJourney();
      c.setForeground(false);
      backend.snap = null;
      await c.refresh();
      expect(tracker.tracking, isFalse);
      expect(notifier.shown.single, startsWith('Jornada encerrada'));
      await c.refresh();
      expect(notifier.shown, hasLength(1));
      c.dispose();
    });
  });

  group('regras puras', () {
    Journey journey(List<Map<String, dynamic>> jobs) => Journey.fromSnapshot('org-1', snapshotJson(jobs: jobs));

    test('nova coleta, horário alterado e cancelamento aparecem uma vez', () {
      final before = journey([jobJson('a'), jobJson('b')]);
      final after = journey([
        jobJson('a', extra: {'window_start': '2026-12-24T13:00:00Z'}),
        jobJson('c', kind: 'delivery'),
      ]);
      expect(journeyChanges(before, after).map((c) => c.title), ['Horário alterado', 'Nova entrega', 'Operação cancelada']);
      expect(journeyChanges(after, after), isEmpty);
      expect(journeyChanges(null, after).single.title, 'Nova jornada');
    });

    test('estado do GPS é o real', () {
      final now = DateTime.utc(2026, 12, 24, 12);
      GpsState state({bool online = true, bool running = true, DateTime? seen}) => gpsStateOf(
        online: online,
        running: running,
        serviceEnabled: true,
        lastSeen: seen,
        serverTime: now,
        staleAfterSeconds: 180,
      );
      expect(state(seen: now), GpsState.active);
      expect(state(), GpsState.locating);
      expect(state(seen: now.subtract(const Duration(minutes: 4))), GpsState.noSignal);
      // Sem internet o GPS continua gravando: a falta de conexão não é falha de GPS.
      expect(state(seen: now.subtract(const Duration(minutes: 30)), online: false), GpsState.active);
      expect(state(seen: now, running: false), GpsState.noSignal);
    });

    test('posição antiga ou imprecisa não serve de origem', () {
      final now = DateTime.utc(2026, 12, 24, 12);
      String? check(double accuracy, DateTime at) =>
          rejectFix(accuracy: accuracy, timestamp: at, now: now, maxAccuracyMeters: 100);
      expect(check(10, now), isNull);
      expect(check(10, now.subtract(const Duration(minutes: 5))), contains('desatualizada'));
      expect(check(350, now), contains('±350 m'));
    });

    test('limites do CRM fora da faixa voltam ao padrão', () {
      final s = TrackingSettings.fromJson({'moving_interval_s': 1, 'stationary_interval_s': 9999, 'accuracy': 'x'});
      expect(s, const TrackingSettings());
    });

    test('navegação usa coordenadas da rota e cai no endereço', () {
      expect(mapsUri('Rua A', latitude: -10.5, longitude: -37.1).queryParameters['destination'], '-10.5,-37.1');
      expect(mapsUri('Rua A').queryParameters['destination'], 'Rua A');
      final withPlan = Journey.fromSnapshot('org-1', {
        ...snapshotJson(jobs: [jobJson('a')]),
        'plan': {'stops': [{'id': 'a', 'latitude': -10.5, 'longitude': -37.1}]},
      });
      expect(withPlan.stops.single.latitude, -10.5);
    });
  });

  Widget app(Widget home, {double textScale = 1, Brightness brightness = Brightness.light}) => MaterialApp(
    theme: buildTheme(brightness),
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(textScale)),
      child: child!,
    ),
    home: home,
  );

  testWidgets('ícone do botão fica à direita do texto e o carregamento bloqueia o toque', (tester) async {
    var taps = 0;
    await tester.pumpWidget(app(Scaffold(body: ActionButton(label: 'Continuar', icon: Icons.arrow_forward_rounded, onPressed: () => taps++))));
    expect(tester.getTopLeft(find.byIcon(Icons.arrow_forward_rounded)).dx, greaterThan(tester.getTopRight(find.text('Continuar')).dx));
    await tester.tap(find.text('Continuar'));
    expect(taps, 1);
    await tester.pumpWidget(app(Scaffold(body: ActionButton(label: 'Iniciar', loadingLabel: 'Iniciando...', loading: true, icon: Icons.play_arrow_rounded, onPressed: () => taps++))));
    await tester.tap(find.text('Iniciando...'));
    expect(taps, 1);
  });

  for (final brightness in Brightness.values) {
    testWidgets('jornada em tela pequena e fonte grande (${brightness.name}): barra fixa sem estouro', (tester) async {
      tester.view.physicalSize = const Size(640, 1136);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      backend.snap = snapshotJson(jobs: [
        jobJson('a', address: 'Avenida Muito Comprida de Testes, 12345 - Bairro Extenso - Cidade', orderNumber: '10'),
        jobJson('b', kind: 'delivery', address: 'Avenida Muito Comprida de Testes, 12345 - Bairro Extenso - Cidade'),
      ]);
      permissions.report = const PermissionReport(
        serviceEnabled: true,
        location: true,
        background: true,
        notifications: false,
        batteryUnrestricted: true,
      );
      final c = (await tester.runAsync(build))!;
      await tester.runAsync(c.refreshPermissions);
      await tester.pumpWidget(app(Scaffold(body: JourneyTab(controller: c)), textScale: 1.4, brightness: brightness));
      await tester.pump();
      expect(tester.takeException(), isNull);
      expect(find.text('Iniciar jornada'), findsOneWidget);
      for (final label in ['Paradas', 'Pendentes', 'Concluídas']) {
        expect(find.text(label), findsOneWidget);
      }
      expect(find.byType(PermissionsBanner), findsOneWidget);
      // A lista é preguiçosa: rola até o fim para montar o cartão da parada e conferir estouros.
      for (final tag in ['Coleta', 'Entrega']) {
        await tester.scrollUntilVisible(find.text(tag), 200, scrollable: find.byType(Scrollable).first);
        expect(find.text(tag), findsOneWidget);
        expect(tester.takeException(), isNull);
      }
      expect(find.byIcon(Icons.call_outlined), findsNothing);
      // A barra fica abaixo da lista, sem cobrir o conteúdo.
      final list = tester.getRect(find.byType(ListView));
      final button = tester.getRect(find.widgetWithText(FilledButton, 'Iniciar jornada'));
      expect(button.top, greaterThanOrEqualTo(list.bottom));
      c.dispose();
    });
  }

  testWidgets('permissões: um item por vez, sem pedir de novo o concedido e sem laço se bloqueada', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    permissions.report = _denied;
    final c = (await tester.runAsync(build))!;
    await tester.pumpWidget(app(PermissionsScreen(controller: c)));
    await tester.pump();
    expect(find.text('Permissões do aplicativo'), findsOneWidget);
    expect(find.text('Permitir o tempo todo'), findsNothing); // só depois da localização
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Continuar')).onPressed, isNull);

    permissions.blocked = true;
    await tester.tap(find.text('Permitir localização'));
    await tester.pumpAndSettle();
    expect(permissions.requested, ['location']);
    await tester.tap(find.text('Abrir configurações').first);
    await tester.pumpAndSettle();
    expect(permissions.requested, ['location', 'settings']);

    permissions.report = const PermissionReport(
      serviceEnabled: true,
      location: true,
      background: true,
      notifications: true,
      batteryUnrestricted: true,
    );
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.text('Concedida'), findsNWidgets(6));
    expect(find.byType(OutlinedButton), findsNothing);
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Continuar')).onPressed, isNotNull);
    c.dispose();
  });

  testWidgets('visualizador: contador, rotação, restaurar e fechar', (tester) async {
    final bytes = <int>[
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6,
      0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0d,
      0x0a, 0x2d, 0xb4, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];
    final file = File('${dir.path}/img.png')..writeAsBytesSync(bytes);
    await tester.pumpWidget(app(MediaViewer(items: [MediaItem.image(FileImage(file)), MediaItem.image(FileImage(file))])));
    expect(find.text('1/2'), findsOneWidget);
    await tester.tap(find.byTooltip('Girar à direita'));
    await tester.pump();
    expect(tester.widget<RotatedBox>(find.byType(RotatedBox).first).quarterTurns, 1);
    await tester.tap(find.byTooltip('Restaurar'));
    await tester.pump();
    expect(tester.widget<RotatedBox>(find.byType(RotatedBox).first).quarterTurns, 0);
    await tester.fling(find.byType(PageView), const Offset(-400, 0), 1000);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('2/2'), findsOneWidget);
    expect(find.byTooltip('Fechar'), findsOneWidget);
  });
}
