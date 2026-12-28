import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/domain/history_filter.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/presentation/history_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/profile_tab.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';

import 'harness.dart';
import 'support.dart';

const _address = 'Rua Muito Comprida das Acácias Amarelas, 12345 - Bairro Extenso - Cidade';

Json _snapshot() => {
  ...snapshotJson(
    started: true,
    jobs: [
      jobJson('a', address: _address, orderNumber: '10'),
      jobJson('b', kind: 'delivery', address: _address, orderNumber: '11'),
      jobJson('c', address: 'Rua B, 2', orderNumber: '12', status: 'collected'),
    ],
  ),
  'vehicle': {'name': 'Fiorino', 'plate': 'ABC1D23', 'brand': 'Fiat', 'model': 'Fiorino', 'fuel_type': 'flex', 'urban_kml': 11.5},
};

final _history = [
  {
    'id': 'h1',
    'vehicle_name': 'Fiorino',
    'plate': 'ABC1D23',
    'started_at': '2026-12-18T11:00:00Z',
    'ended_at': '2026-12-18T19:30:00Z',
    'gps_distance_km': 38.0,
  },
  {'id': 'h2', 'vehicle_name': 'Saveiro', 'plate': 'XYZ9K87', 'ended_at': '2026-12-15T13:00:00Z', 'cancel_reason': 'Cliente ausente'},
];

const _detail = {
  'shift': {'started_at': '2026-12-18T11:00:00Z', 'ended_at': '2026-12-18T19:30:00Z', 'gps_distance_km': 38.0},
  'jobs': [
    {'id': 'x', 'kind': 'pickup', 'status': 'received'},
    {'id': 'y', 'kind': 'delivery', 'status': 'delivered'},
    {'id': 'z', 'kind': 'delivery', 'status': 'cancelled'},
  ],
  'expenses_total': 120.0,
};

void main() {
  late Directory dir;
  late Harness h;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('evolucao_test_');
    h = Harness(dir);
  });

  tearDown(() {
    try {
      dir.deleteSync(recursive: true);
    } on FileSystemException {
      // Windows pode segurar a pasta por um instante.
    }
  });

  group('financeiro', () {
    test('soma as despesas por tipo sem inventar consumo', () {
      final totals = ExpenseTotals.of([
        {'category': 'fuel', 'amount': 150.0, 'liters': 25},
        {'category': 'toll', 'amount': '12.50'},
      ]);
      expect((totals.total, totals.fuel, totals.other, totals.liters), (162.5, 150.0, 12.5, 25.0));
      expect(const VehicleInfo(fuelType: 'flex').consumptionLabel, notConfigured);
      expect(const VehicleInfo(fuelType: 'flex', urbanKml: 11.5).consumptionLabel, '11,5 km/L');
      expect(const VehicleInfo(fuelType: 'gnv', gnvUrbanKmm3: 12, urbanKml: 9).consumptionLabel, '12 km/m³');
      expect(const VehicleInfo().fuelLabel, notConfigured);
    });

    test('distância percorrida: GPS completo ou hodômetro', () {
      expect(traveledKm({'gps_quality': 'complete', 'gps_distance_km': 38}), 38);
      expect(traveledKm({'gps_quality': 'partial', 'gps_distance_km': 3, 'initial_odometer_km': 100, 'final_odometer_km': 160}), 60);
      expect(traveledKm({}), isNull);
    });

    test('coletas e entregas do histórico ignoram as canceladas', () {
      final totals = HistoryTotals.of(_detail);
      expect((totals.pickups, totals.deliveries, totals.expenses), (1, 1, 120.0));
    });
  });

  test('cache de despesas e de detalhes é apagado ao sair da conta', () async {
    h.backend.snap = _snapshot();
    h.backend.expenseRows = [
      {'id': 'e1', 'category': 'toll', 'amount': 10.0, 'description': 'Pedágio'},
    ];
    h.backend.detail = _detail;
    final c = await h.build();
    await c.shiftExpenses('shift-1');
    await c.historySummary('h1');
    expect(await h.local.read('expenses_user-1_shift-1'), isNotNull);
    expect(await h.local.read('history_detail_user-1_h1'), isNotNull);
    await c.shutdown();
    expect(await h.local.read('expenses_user-1_shift-1'), isNull);
    expect(await h.local.read('history_detail_user-1_h1'), isNull);
  });

  Future<MotoristaController> open(
    WidgetTester tester,
    Widget Function(MotoristaController) screen, {
    Brightness brightness = Brightness.light,
    Size size = const Size(360, 760),
    double textScale = 1,
  }) async {
    tester.view.physicalSize = size * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = (await tester.runAsync(h.build))!;
    final services = (await tester.runAsync(h.services))!;
    await tester.runAsync(c.refreshPermissions);
    await tester.pumpWidget(
      AppScope(
        services: services,
        child: MaterialApp(
          theme: buildTheme(brightness),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(textScale)),
            child: child!,
          ),
          home: Scaffold(body: screen(c)),
        ),
      ),
    );
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    return c;
  }

  Future<void> reveal(WidgetTester tester, Finder finder) async {
    await tester.scrollUntilVisible(finder, 120, scrollable: find.byType(Scrollable).first);
    expect(tester.takeException(), isNull);
  }

  testWidgets('dois equipamentos no mesmo endereço: cada um identificado, com três ações e a própria confirmação', (tester) async {
    h.backend.snap = _snapshot();
    final semantics = tester.ensureSemantics();
    final c = await open(tester, (c) => JourneyTab(controller: c), size: const Size(400, 3000));
    expect(find.text(_address), findsOneWidget);
    // Tipo, marca e modelo formam um único campo "Equipamento", como na referência.
    for (final label in ['Equipamento', 'Cliente']) {
      expect(find.text(label), findsNWidgets(3));
    }
    for (final action in ['Fotos', 'Ocorrência', 'Google Maps']) {
      expect(find.text(action), findsNWidgets(3));
    }
    // As três ações ficam na mesma linha e com a mesma altura.
    final row = ['Fotos', 'Ocorrência', 'Google Maps']
        .map((t) => tester.getRect(find.widgetWithText(OutlinedButton, t).first))
        .toList();
    expect(row.map((r) => r.top).toSet(), hasLength(1));
    expect(row.map((r) => r.height).toSet(), hasLength(1));
    expect(find.text('Confirmar coleta'), findsOneWidget);
    expect(find.text('Confirmar entrega'), findsOneWidget);
    expect(find.text('Navegar no Google Maps'), findsNothing);
    // Resumo conta equipamentos, não endereços: 2 pendentes e 1 concluído em 2 paradas.
    expect(find.bySemanticsLabel('Paradas: 2'), findsOneWidget);
    expect(find.bySemanticsLabel('Pendentes: 2'), findsOneWidget);
    expect(find.bySemanticsLabel('Concluídos: 1'), findsOneWidget);
    expect(tester.takeException(), isNull);
    semantics.dispose();
    c.dispose();
  });

  testWidgets('financeiro da jornada: despesas reais e ganhos não configurados', (tester) async {
    h.backend.snap = _snapshot();
    h.backend.expenseRows = [
      {'id': 'e1', 'category': 'toll', 'amount': 12.5, 'description': 'Pedágio'},
    ];
    final c = await open(tester, (c) => JourneyTab(controller: c), size: const Size(400, 3200));
    // O resumo financeiro saiu da tela principal: abre pelo botão do cartão.
    expect(find.text('Ganhos do motorista'), findsNothing);
    await tester.tap(find.text('Financeiro'));
    await tester.pumpAndSettle();
    expect(find.textContaining('12,50'), findsWidgets);
    expect(find.text('Ganhos do motorista'), findsOneWidget);
    expect(find.text(notConfigured), findsOneWidget);
    expect(find.text('11,5 km/L'), findsOneWidget);
    c.dispose();
  });

  for (final brightness in Brightness.values) {
    testWidgets('tela de 320 dp com fonte grande (${brightness.name}): jornada, perfil e histórico sem estouro', (tester) async {
      h.backend.snap = _snapshot();
      h.backend.historyRows = _history;
      h.backend.detail = _detail;
      const small = Size(320, 640);

      var c = await open(tester, (c) => JourneyTab(controller: c), brightness: brightness, size: small, textScale: 1.6);
      await tester.scrollUntilVisible(find.text('Financeiro'), 120, scrollable: find.byType(Scrollable).first);
      await tester.tap(find.text('Financeiro'));
      await tester.pumpAndSettle();
      expect(find.text('Despesas da jornada'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.byTooltip('Fechar'));
      await tester.pumpAndSettle();
      await reveal(tester, find.text('Confirmar entrega'));
      c.dispose();

      c = await open(tester, (c) => ProfileTab(controller: c), brightness: brightness, size: small, textScale: 1.6);
      await tester.runAsync(() => c.loadHistory(reset: true));
      await tester.pump();
      await reveal(tester, find.text('Meu veículo'));
      await tester.tap(find.text('Meu veículo'));
      await tester.pumpAndSettle();
      expect(find.text('Consumo médio'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await reveal(tester, find.text('Dados pessoais'));
      await tester.tap(find.text('Dados pessoais'));
      await tester.pumpAndSettle();
      await reveal(tester, find.text('Sair da conta'));
      await tester.pageBack();
      await tester.pumpAndSettle();
      c.dispose();

      c = await open(tester, (c) => HistoryTab(controller: c), brightness: brightness, size: small, textScale: 1.6);
      await tester.runAsync(() => c.loadHistory(reset: true));
      await tester.pumpAndSettle();
      for (final filter in ['Tudo', '7 dias', '30 dias', '90 dias', 'Todas', 'Concluídas', 'Canceladas']) {
        expect(find.text(filter), findsOneWidget);
      }
      await reveal(tester, find.text('Saveiro · XYZ9K87'));
      c.dispose();
    });
  }

  testWidgets('cartão do histórico mostra coletas, entregas e despesas; filtro por situação', (tester) async {
    h.backend.historyRows = _history;
    h.backend.detail = _detail;
    final c = await open(tester, (c) => HistoryTab(controller: c), size: const Size(400, 1400));
    await tester.runAsync(() => c.loadHistory(reset: true));
    for (var i = 0; i < 4; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump();
    }
    expect(find.text('1 coleta · 1 entrega'), findsOneWidget);
    expect(find.textContaining('120,00'), findsOneWidget);
    expect(find.text('38,0 km'), findsOneWidget);
    await tester.tap(find.text('Canceladas'));
    await tester.pumpAndSettle();
    expect(find.text('Fiorino · ABC1D23'), findsNothing);
    expect(find.text('Saveiro · XYZ9K87'), findsOneWidget);
    c.dispose();
  });

  testWidgets('permissões: botões com a mesma largura e alinhados ao título', (tester) async {
    h.permissions.report = const PermissionReport.unknown();
    final c = await open(tester, (c) => PermissionsScreen(controller: c), size: const Size(360, 1600));
    final buttons = find.descendant(of: find.byType(Card), matching: find.byType(OutlinedButton));
    expect(buttons, findsWidgets);
    final rects = [for (final e in buttons.evaluate()) tester.getRect(find.byWidget(e.widget))];
    expect(rects.map((r) => r.left.round()).toSet(), hasLength(1));
    expect(rects.map((r) => r.width.round()).toSet(), hasLength(1));
    expect(rects.map((r) => r.height.round()).toSet(), hasLength(1));
    // O botão começa na mesma margem do ícone, não deslocado pela coluna dele.
    final icon = tester.getRect(find.descendant(of: find.byType(Card), matching: find.byType(Icon)).first);
    expect((rects.first.left - icon.left).abs(), lessThan(2));
    expect(tester.takeException(), isNull);
    c.dispose();
  });
}
