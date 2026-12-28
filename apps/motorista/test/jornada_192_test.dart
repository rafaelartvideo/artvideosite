import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/confirm_drafts.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/confirm_draft.dart';
import 'package:motorista_union/modules/motorista/domain/journey_route.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/domain/profile.dart';
import 'package:motorista_union/modules/motorista/presentation/profile_pages.dart';
import 'package:motorista_union/shared/theme/theme.dart';

import 'harness.dart';
import 'support.dart';

/// Deixa terminar o que ficou em segundo plano antes de descartar o controlador.
Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 60));

void main() {
  group('rota da jornada', () {
    test('paradas na ordem do CRM, sem reordenar; endereço repetido vira uma só', () async {
      final dir = Directory.systemTemp.createTempSync('rota_');
      addTearDown(() => dir.deleteSync(recursive: true));
      final h = Harness(dir);
      h.backend.snap = snapshotJson(
        started: true,
        plan: ['c', 'a', 'b'],
        jobs: [
          jobJson('a', address: 'Rua Um, 1'),
          jobJson('b', address: 'Rua Um, 1', status: 'collected'),
          jobJson('c', address: 'Rua Dois, 2', status: 'collected'),
        ],
      );
      final c = await h.build();
      final stops = routeStops(c.journey!);
      expect(stops.map((s) => s.group.address), ['Rua Dois, 2', 'Rua Um, 1']);
      // Concluída sai da navegação, mas continua consultável.
      expect(stops.map((s) => s.pending), [false, true]);
      expect(stops.last.destination, 'Rua Um, 1');
      await settle();
      c.dispose();
    });

    test('acima do limite a rota é dividida em trechos, sem perder destino', () {
      final destinations = [for (var i = 1; i <= 9; i++) 'destino $i'];
      final segments = routeSegments(destinations);
      expect(segments.map((s) => s.length), [4, 4, 1]);
      expect(segments.expand((s) => s), destinations);
      final uri = routeUri(segments.first);
      expect(uri.queryParameters['destination'], 'destino 4');
      expect(uri.queryParameters['waypoints'], 'destino 1|destino 2|destino 3');
      expect(routeUri(segments.last).queryParameters.containsKey('waypoints'), isFalse);
    });

    test('pontos próximos se juntam de longe e se separam ao aproximar', () {
      final points = [(-10.9470, -37.0730), (-10.9475, -37.0732), (-10.9900, -37.0500)];
      expect(clusterPoints(points, 11, 40), [
        [0, 1],
        [2],
      ]);
      expect(clusterPoints(points, 18, 40), hasLength(3));
    });
  });

  group('rascunho da confirmação', () {
    late Directory dir;
    late DateTime now;
    late ConfirmDrafts drafts;

    setUp(() {
      dir = Directory.systemTemp.createTempSync('rascunho_');
      now = DateTime.utc(2026, 12, 28, 12);
      drafts = ConfirmDrafts(MemoryLocalStore(dir), clock: () => now);
    });
    tearDown(() => dir.deleteSync(recursive: true));

    String photo(String name) => (File('${dir.path}/$name')..writeAsStringSync('x')).path;

    test('move o arquivo para o rascunho, recupera e não duplica', () async {
      final temp = photo('foto.jpg');
      final kept = drafts.keep('stop-1', temp);
      expect(File(temp).existsSync(), isFalse);
      expect(File(kept).existsSync(), isTrue);
      expect(drafts.keep('stop-1', kept), kept);
      await drafts.save('u', 'o', 'stop-1', ConfirmDraft(recipient: 'Maria', notes: 'ok', evidences: [DraftFile(kept)]));
      final draft = (await drafts.read('u', 'o', 'stop-1'))!;
      expect([draft.recipient, draft.notes, draft.evidences.single.path], ['Maria', 'ok', kept]);
      // Outro usuário, empresa ou parada não enxergam o rascunho.
      expect(await drafts.read('outro', 'o', 'stop-1'), isNull);
      expect(await drafts.read('u', 'outra', 'stop-1'), isNull);
      await drafts.discard('u', 'o', 'stop-1');
      expect(await drafts.read('u', 'o', 'stop-1'), isNull);
      expect(File(kept).existsSync(), isFalse);
    });

    test('arquivo que sumiu não volta e rascunho vencido é apagado', () async {
      await drafts.save('u', 'o', 's', const ConfirmDraft(notes: 'x', evidences: [DraftFile('/nao/existe.jpg')]));
      expect((await drafts.read('u', 'o', 's'))!.evidences, isEmpty);
      now = now.add(draftMaxAge + const Duration(minutes: 1));
      expect(await drafts.read('u', 'o', 's'), isNull);
    });

    test('nome já preenchido com o cliente não é rascunho', () {
      expect(const ConfirmDraft(recipient: 'Maria').hasContent('Maria'), isFalse);
      expect(const ConfirmDraft(recipient: 'João').hasContent('Maria'), isTrue);
    });

    test('confirmar apaga o rascunho; restaurar não confirma nada', () async {
      final h = Harness(dir);
      h.backend.snap = snapshotJson(started: true, jobs: [jobJson('a')]);
      final c = await h.build();
      h.backend.offline = true;
      final stop = c.journey!.stops.single;
      final kept = c.drafts.keep(stop.id, (await c.capturePhoto())!);
      await c.saveDraft(stop, ConfirmDraft(recipient: 'João', evidences: [DraftFile(kept)]));
      expect((await c.readDraft(stop))!.recipient, 'João');
      expect(c.engine.pending, isEmpty);
      expect(await c.confirmOperations([StopConfirmation(stop, recipient: 'João')], [kept]), isNull);
      expect(await c.readDraft(stop), isNull);
      expect(c.engine.pending.where((o) => o.kind == OpKind.confirm), hasLength(1));
      await settle();
      c.dispose();
    });
  });

  test('tempo de atividade em palavras; sem data, traço', () {
    final now = DateTime.utc(2026, 12, 28);
    DateTime ago(int days) => now.subtract(Duration(days: days));
    expect(activityLabel(null, now), '—');
    expect(activityLabel(ago(0), now), 'Hoje');
    expect(activityLabel(ago(1), now), '1 dia');
    expect(activityLabel(ago(245), now), '8 meses');
    expect(activityLabel(ago(364), now), '11 meses');
    expect(activityLabel(ago(800), now), '2 anos');
  });

  testWidgets('sem jornada aberta, Meu veículo mostra o veículo que o servidor informa', (tester) async {
    final summary = ProfileSummary.fromJson({
      'vehicle': {'name': 'Fiorino', 'plate': 'ABC1D23', 'brand': 'Fiat', 'model': 'Furgão', 'fuel_type': 'flex', 'urban_kml': 11.5},
    });
    final dir = Directory.systemTemp.createTempSync('veiculo_');
    addTearDown(() => dir.deleteSync(recursive: true));
    final c = (await tester.runAsync(() => Harness(dir).build()))!;
    await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: VehiclePage(controller: c, summary: summary)));
    await tester.pump();
    expect(find.text('Fiat'), findsOneWidget);
    expect(find.text('ABC1D23'), findsOneWidget);
    expect(find.text('11,5 km/L'), findsOneWidget);
    expect(find.text('Nenhum veículo atribuído.'), findsNothing);
    await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: VehiclePage(controller: c, summary: const ProfileSummary())));
    await tester.pump();
    expect(find.text('Nenhum veículo atribuído.'), findsOneWidget);
    c.dispose();
  });
}
