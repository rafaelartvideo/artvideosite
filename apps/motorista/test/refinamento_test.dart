import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/history_filter.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/presentation/home.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/operation_sheet.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/formatters/money_input.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/floating_nav.dart';

import 'harness.dart';
import 'support.dart';

const _address = 'Rua X, 1 - Centro';

/// Deixa o envio em segundo plano terminar antes de descartar o controlador.
Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 100));

void main() {
  late Directory dir;
  late Harness h;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('refino_test_');
    h = Harness(dir);
  });

  tearDown(() {
    try {
      dir.deleteSync(recursive: true);
    } on FileSystemException {
      // Windows pode segurar a pasta por um instante.
    }
  });

  Widget app(Widget home) => MaterialApp(theme: buildTheme(Brightness.dark), home: home);

  group('menu flutuante', () {
    test('ignora tremida, encolhe descendo, volta subindo e no topo', () {
      final nav = NavCollapse();
      for (var i = 0; i < 20; i++) {
        expect(nav.scroll(i.isEven ? 6 : -6, 100), isFalse);
      }
      expect(nav.collapsed, isFalse);
      nav.scroll(20, 120);
      expect(nav.scroll(20, 140), isTrue);
      expect(nav.collapsed, isTrue);
      expect(nav.scroll(-40, 100), isTrue);
      expect(nav.collapsed, isFalse);
      nav.scroll(40, 140);
      expect(nav.scroll(-1, 0), isTrue);
      expect(nav.collapsed, isFalse);
    });
  });

  group('formatos', () {
    test('máscara de moeda entra pelos centavos', () {
      TextEditingValue type(String text) =>
          const BrlInputFormatter().formatEditUpdate(TextEditingValue.empty, TextEditingValue(text: text));
      expect(type('5').text, '0,05');
      expect(type('123456').text, '1.234,56');
      expect(type('abc').text, '');
      expect(parseBrl('1.234,56'), 1234.56);
      expect(parseBrl(''), isNull);
      // Antes, "40.5" virava 405 litros.
      expect(parseDecimal('40.5'), 40.5);
      expect(parseDecimal('40,5'), 40.5);
    });

    test('jornada de vários dias mostra a data do término e os dias', () {
      final start = DateTime(2026, 12, 19, 13, 13);
      final end = DateTime(2026, 12, 23, 18, 33);
      expect(formatDuration(end.difference(start)), '4 d 5 h 20 min');
      expect(formatPeriod(start, end), '19/12/2026 • 13:13 – 23/12/2026 • 18:33');
      expect(formatPeriod(start, DateTime(2026, 12, 19, 18, 33)), '19/12/2026 • 13:13 – 18:33');
    });

    test('filtro do histórico por período e situação', () {
      final now = DateTime.utc(2026, 12, 27);
      final list = [
        {'id': 'a', 'ended_at': '2026-12-26T12:00:00Z'},
        {'id': 'b', 'ended_at': '2026-12-10T12:00:00Z', 'cancel_reason': 'sem cliente'},
        {'id': 'c', 'ended_at': '2026-08-01T12:00:00Z'},
      ];
      List<Object?> ids(HistoryPeriod p, HistoryStatus s) => [for (final r in filterHistory(list, p, s, now)) r['id']];
      expect(ids(HistoryPeriod.week, HistoryStatus.all), ['a']);
      expect(ids(HistoryPeriod.month, HistoryStatus.cancelled), ['b']);
      expect(ids(HistoryPeriod.all, HistoryStatus.finished), ['a', 'c']);
      expect(periodNeedsMore(list, 30, HistoryPeriod.week, now), isFalse);
      expect(periodNeedsMore(list.sublist(0, 1), 30, HistoryPeriod.week, now), isTrue);
    });
  });

  group('anexos e despesas', () {
    File file(String name, List<int> bytes) => File('${dir.path}/$name')..writeAsBytesSync(bytes);
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 2, 3];
    const mp4 = [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0];

    test('recusa formato e duração fora da regra e nunca apaga o original', () async {
      h.backend.snap = snapshotJson(started: true);
      final c = await h.build();
      final photo = file('ok.jpg', jpeg);
      final text = file('nota.txt', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      final video = file('longo.mp4', mp4);
      h.photos.gallery = [photo.path, text.path];
      var accepted = await c.pickAttachments(fromFiles: false, videos: true, limit: 6);
      expect(accepted, hasLength(1));
      expect(c.mediaError, contains('JPG'));
      expect(accepted.single.path, isNot(photo.path));
      await c.discardTemporaryPhotos([accepted.single.path]);
      expect(photo.existsSync(), isTrue);

      h.photos.duration = const Duration(seconds: 90);
      h.photos.files = [video.path];
      accepted = await c.pickAttachments(fromFiles: true, videos: true, limit: 6);
      expect(accepted, isEmpty);
      expect(c.mediaError, contains('segundos'));

      h.photos.files = [photo.path, photo.path, photo.path];
      accepted = await c.pickAttachments(fromFiles: true, videos: false, limit: 1);
      expect(accepted, hasLength(1));
      expect(c.mediaError, contains('mais 1'));
      await c.discardTemporaryPhotos([accepted.single.path]);
      c.dispose();
    });

    test('despesa com comprovante vai para a fila com o arquivo guardado no aparelho', () async {
      h.backend.snap = snapshotJson(started: true);
      final c = await h.build();
      h.backend.offline = true;
      final receipt = file('recibo.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      final error = await c.addExpense(category: 'toll', amount: 12.5, description: 'Pedágio', receipt: receipt.path);
      expect(error, isNull);
      final op = c.engine.pending.singleWhere((o) => o.kind == OpKind.expense);
      expect(op.receiptPath, endsWith('receipt.png'));
      expect(File(op.receiptPath!).existsSync(), isTrue);
      expect(op.photoPaths, contains(op.receiptPath));
      await settle();
      c.dispose();
    });

    test('combustível sem litros é recusado', () async {
      h.backend.snap = snapshotJson(started: true);
      final c = await h.build();
      expect(await c.addExpense(category: 'fuel', amount: 100, description: 'Gasolina'), contains('litros'));
      expect(c.engine.pending, isEmpty);
      c.dispose();
    });

    test('ocorrência fica no equipamento informado', () async {
      h.backend.snap = snapshotJson(started: true, jobs: [jobJson('a', address: _address), jobJson('b', address: _address)]);
      final c = await h.build();
      expect(await c.reportIncident(c.journey!.stops.first, 'absent', 'Ninguém atendeu'), isNull);
      expect(c.incidentsOf('a'), hasLength(1));
      expect(c.incidentsOf('b'), isEmpty);
      expect(c.journey!.stops.first.status, 'assigned');
      c.dispose();
    });
  });

  group('confirmação individual', () {
    void tall(WidgetTester tester) {
      tester.view.physicalSize = const Size(800, 3200);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
    }

    testWidgets('mesmo endereço: cada equipamento tem a própria ação e o próprio modal', (tester) async {
      tall(tester);
      h.backend.snap = snapshotJson(started: true, jobs: [
        jobJson('a', address: _address, orderNumber: '10'),
        jobJson('b', kind: 'delivery', address: _address, orderNumber: '20', extra: {'collect_payment': true}),
      ]);
      final c = (await tester.runAsync(h.build))!;
      await tester.pumpWidget(app(Scaffold(body: JourneyTab(controller: c))));
      await tester.pump();
      expect(find.widgetWithText(FilledButton, 'Confirmar coleta'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Confirmar entrega'), findsOneWidget);
      expect(find.byType(Checkbox), findsNothing);
      expect(find.text('Aguardando início'), findsNothing);

      await tester.tap(find.widgetWithText(FilledButton, 'Confirmar entrega'));
      await tester.pumpAndSettle();
      final sheet = find.byType(OperationSheet);
      expect(sheet, findsOneWidget);
      expect(find.descendant(of: sheet, matching: find.text('OS #10')), findsNothing);
      expect(find.descendant(of: sheet, matching: find.textContaining('Comprovante de pagamento')), findsWidgets);
      // Os avisos só aparecem ao tentar confirmar, e nada é registrado enquanto faltar algo.
      expect(find.text('Adicione uma foto ou vídeo.'), findsNothing);
      await tester.tap(find.descendant(of: sheet, matching: find.widgetWithText(FilledButton, 'Confirmar entrega')));
      await tester.pumpAndSettle();
      expect(find.text('Adicione uma foto ou vídeo.'), findsOneWidget);
      expect(find.text('Anexe o comprovante de pagamento.'), findsOneWidget);
      expect(sheet, findsOneWidget);
      expect(c.engine.pending, isEmpty);
      expect(tester.takeException(), isNull);
      c.dispose();
    });

    testWidgets('equipamento concluído mostra o estado final sem botão repetido', (tester) async {
      tall(tester);
      h.backend.snap = snapshotJson(started: true, jobs: [
        jobJson('a', address: _address, status: 'collected', extra: {'collected_at': '2026-12-22T11:30:00Z', 'recipient': 'Maria'}),
        jobJson('b', kind: 'delivery', address: _address),
      ]);
      final c = (await tester.runAsync(h.build))!;
      await tester.pumpWidget(app(Scaffold(body: JourneyTab(controller: c))));
      await tester.pump();
      expect(find.textContaining('Coletado às'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Confirmar coleta'), findsNothing);
      expect(find.widgetWithText(FilledButton, 'Confirmar entrega'), findsOneWidget);
      expect(find.textContaining('1 de 2 concluídos'), findsWidgets);
      c.dispose();
    });

    test('confirmar um equipamento não conclui o outro da parada', () async {
      h.backend.snap = snapshotJson(started: true, jobs: [jobJson('a', address: _address), jobJson('b', address: _address)]);
      final c = await h.build();
      h.backend.offline = true;
      final photo = (await c.capturePhoto())!;
      final stop = c.journey!.stops.firstWhere((s) => s.id == 'b');
      expect(await c.confirmOperations([StopConfirmation(stop, recipient: 'Maria')], [photo]), isNull);
      final confirms = c.engine.pending.where((o) => o.kind == OpKind.confirm);
      expect(confirms.map((o) => o.jobId), ['b']);
      expect(c.journey!.stops.firstWhere((s) => s.id == 'a').driverDone, isFalse);
      await settle();
      c.dispose();
    });
  });

  group('teclado e tela pequena', () {
    for (final label in ['Confirmar entrega', 'Despesas da jornada']) {
      testWidgets('$label: teclado aberto e fonte grande sem estouro', (tester) async {
        tester.view.physicalSize = const Size(640, 1136);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        h.backend.snap = snapshotJson(started: true, jobs: [
          jobJson('b', kind: 'delivery', address: _address, extra: {'collect_payment': true}),
        ]);
        final c = (await tester.runAsync(h.build))!;
        await tester.pumpWidget(MaterialApp(
          theme: buildTheme(Brightness.light),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(textScaler: const TextScaler.linear(1.4)),
            child: child!,
          ),
          home: Scaffold(body: JourneyTab(controller: c)),
        ));
        await tester.pump();
        if (label == 'Despesas da jornada') {
          await tester.tap(find.text('Financeiro'));
          await tester.pumpAndSettle();
        }
        final open = find.text(label);
        if (label == 'Confirmar entrega') await tester.scrollUntilVisible(open, 200, scrollable: find.byType(Scrollable).first);
        await tester.ensureVisible(open);
        await tester.pumpAndSettle();
        await tester.tap(open);
        await tester.pumpAndSettle();
        tester.view.viewInsets = const FakeViewPadding(bottom: 560);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        c.dispose();
      });
    }
  });

  group('estrutura principal', () {
    testWidgets('abas do menu flutuante e Ajustes na engrenagem', (tester) async {
      tester.view.physicalSize = const Size(720, 1600);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      h.backend.snap = snapshotJson(jobs: [jobJson('a')]);
      h.location.fix = null;
      final c = (await tester.runAsync(h.build))!;
      final services = (await tester.runAsync(h.services))!;
      await tester.pumpWidget(AppScope(services: services, child: app(HomeShell(controller: c))));
      await tester.pumpAndSettle();
      final nav = find.byType(FloatingNavBar);
      expect(nav, findsOneWidget);
      for (final label in ['Jornada', 'Mapa', 'Histórico', 'Perfil']) {
        expect(find.descendant(of: nav, matching: find.text(label)), findsOneWidget);
      }
      await tester.tap(find.descendant(of: nav, matching: find.text('Histórico')));
      await tester.pumpAndSettle();
      expect(find.text('Jornadas encerradas'), findsOneWidget);
      await tester.tap(find.descendant(of: nav, matching: find.text('Perfil')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Motorista ·'), findsOneWidget);
      expect(find.text('Meu veículo'), findsOneWidget);
      final profile = find.ancestor(of: find.text('Meu veículo'), matching: find.byType(Scrollable)).first;
      await tester.scrollUntilVisible(find.text('Dados pessoais'), 100, scrollable: profile);
      await tester.ensureVisible(find.text('Dados pessoais'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Dados pessoais'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('Sair da conta'), 200, scrollable: find.byType(Scrollable).last);
      expect(find.text('Sair da conta'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Ajustes'));
      await tester.pumpAndSettle();
      expect(find.text('Permissões do aplicativo'), findsWidgets);
      expect(find.byType(FloatingNavBar), findsNothing);
      expect(tester.takeException(), isNull);
      c.dispose();
    });
  });
}
