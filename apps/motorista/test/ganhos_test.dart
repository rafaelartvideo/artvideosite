import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/earnings.dart';
import 'package:motorista_union/modules/motorista/presentation/earnings_page.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';

import 'harness.dart';
import 'support.dart';

final _predicted = <String, dynamic>{
  'shift_id': 'shift-1',
  'open': true,
  'configured': true,
  'total': 90,
  'status': 'predicted',
  'lines': [
    {'kind': 'pickup', 'quantity': 3, 'unitAmount': 10, 'amount': 30, 'status': 'predicted'},
    {'kind': 'delivery', 'quantity': 4, 'unitAmount': 15, 'amount': 60, 'status': 'predicted'},
  ],
};

final _earnings = <String, dynamic>{
  'configured': true,
  'totals': {'today': 25, 'week': 40, 'month': 120, 'total': 300},
  'awaiting': 45,
  'to_receive': 55,
  'received': 200,
  'current': null,
  'journeys': [
    {
      'shift_id': 'h1',
      'ended_at': '2026-12-18T19:30:00Z',
      'total': 25,
      'status': 'computed',
      'km': 38,
      'minutes': 510,
      'lines': [
        {'kind': 'pickup', 'quantity': 1, 'unit_amount': 10, 'amount': 10, 'status': 'computed'},
        {'kind': 'delivery', 'quantity': 1, 'unit_amount': 15, 'amount': 15, 'status': 'computed'},
      ],
    },
  ],
  'payments': [
    {'id': 'p1', 'occurred_at': '2026-12-19T12:00:00Z', 'amount': 200, 'method': 'Pix', 'reversed': false},
  ],
};

Json _manualService() => jobJson(
  'm1',
  kind: 'delivery',
  extra: {'order_number': null, 'is_manual': true, 'is_service': true, 'requires_evidence': false, 'priority': 2},
);

void main() {
  late Directory dir;
  late Harness h;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('ganhos_test_');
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

  group('composição', () {
    test('agrupa por tipo com quantidade e valor, e mantém cada ajuste com o motivo', () {
      final groups = groupPayLines([
        PayLine.fromJson({'kind': 'delivery', 'quantity': 1, 'unit_amount': 15, 'amount': 15}),
        PayLine.fromJson({'kind': 'pickup', 'quantity': 1, 'unit_amount': 10, 'amount': 10}),
        PayLine.fromJson({'kind': 'pickup', 'quantity': 1, 'unit_amount': 10, 'amount': 10}),
        PayLine.fromJson({'kind': 'adjustment', 'amount': -5, 'reason': 'Atraso combinado'}),
      ]);
      expect([for (final g in groups) g.label], ['Coletas', 'Entregas', 'Ajuste']);
      expect(groups.first.detail, startsWith('2 × '));
      expect([for (final g in groups) g.amount], [20, 15, -5]);
      expect(groups.last.detail, 'Atraso combinado');
    });

    test('valores unitários diferentes mostram só a quantidade', () {
      final groups = groupPayLines([
        PayLine.fromJson({'kind': 'pickup', 'unit_amount': 10, 'amount': 10}),
        PayLine.fromJson({'kind': 'pickup', 'unit_amount': 12, 'amount': 12}),
      ]);
      expect(groups.single.detail, '2');
      expect(groups.single.amount, 22);
    });

    test('servidor sem remuneração cadastrada não vira valor', () {
      expect(Earnings.fromJson({'configured': false}).isEmpty, isTrue);
      expect(const JourneyEarnings(configured: false, status: 'predicted').hasValue, isFalse);
    });
  });

  test('sem internet mostra a última leitura; sair da conta apaga', () async {
    h.backend.earningsData = _earnings;
    final c = await h.build();
    final online = await c.earnings();
    expect((online.data!.total, online.savedAt), (300, null));
    h.backend.offline = true;
    final cached = await c.earnings();
    expect(cached.data!.toReceive, 55);
    expect(cached.savedAt, isNotNull);
    expect(await h.local.read('earnings_user-1_org-1'), isNotNull);
    h.backend.offline = false;
    await c.shutdown();
    expect(await h.local.read('earnings_user-1_org-1'), isNull);
  });

  test('servidor antigo não oferece ganhos e nada é inventado', () async {
    final c = await h.build();
    final value = await c.earnings();
    expect((value.data, value.failed), (null, false));
    c.dispose();
  });

  test('serviço manual sem evidência obrigatória é confirmado sem foto', () async {
    h.backend.snap = snapshotJson(started: true, jobs: [_manualService()]);
    final c = await h.build();
    final stop = c.journey!.stops.single;
    expect((stop.operationLabel, stop.orderLabel, stop.priorityLabel), ('Serviço', 'Sem OS', 'Urgente'));
    final error = await c.confirmOperations([StopConfirmation(stop, recipient: 'Maria')], []);
    expect(error, isNull);
    expect(c.journey!.stops.single.status, 'delivered');
    // O envio segue em segundo plano: espera antes de encerrar o controlador.
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(h.backend.ran.where((r) => r.startsWith('confirm')), hasLength(1));
    c.dispose();
  });

  Future<MotoristaController> open(WidgetTester tester, Widget Function(MotoristaController) screen) async {
    tester.view.physicalSize = const Size(400, 3200) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = (await tester.runAsync(h.build))!;
    final services = (await tester.runAsync(h.services))!;
    await tester.runAsync(c.refreshPermissions);
    await tester.pumpWidget(
      AppScope(
        services: services,
        child: MaterialApp(theme: buildTheme(Brightness.dark), home: Scaffold(body: screen(c))),
      ),
    );
    await settle(tester);
    return c;
  }

  testWidgets('Meus ganhos: totais, jornadas com composição e pagamentos', (tester) async {
    h.backend.earningsData = _earnings;
    final c = await open(tester, (c) => EarningsPage(controller: c));
    for (final label in ['Hoje', 'Semana', 'Mês', 'Total', 'Aguardando aprovação', 'A receber', 'Recebido']) {
      expect(find.textContaining(label), findsWidgets);
    }
    expect(find.textContaining('300,00'), findsOneWidget);
    expect(find.textContaining('Pix'), findsOneWidget);
    await tester.tap(find.byType(ExpansionTile));
    await settle(tester);
    expect(find.textContaining('Coletas · 1 ×'), findsOneWidget);
    expect(tester.takeException(), isNull);
    c.dispose();
  });

  testWidgets('Meus ganhos sem remuneração cadastrada explica o estado vazio', (tester) async {
    final c = await open(tester, (c) => EarningsPage(controller: c));
    expect(find.text('Remuneração não configurada.'), findsOneWidget);
    expect(find.text('Jornadas encerradas'), findsOneWidget);
    c.dispose();
  });

  testWidgets('botão Financeiro da jornada mostra os ganhos previstos com a composição', (tester) async {
    h.backend.journeyEarningsData = _predicted;
    final c = await open(tester, (c) => JourneyTab(controller: c));
    await tester.tap(find.text('Financeiro'));
    await settle(tester);
    expect(find.text('Ganhos do motorista'), findsOneWidget);
    expect(find.textContaining('90,00'), findsOneWidget);
    expect(find.textContaining('Previsto'), findsOneWidget);
    expect(find.textContaining('Entregas · 4 ×'), findsOneWidget);
    expect(tester.takeException(), isNull);
    c.dispose();
  });
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 100));
  }
}
