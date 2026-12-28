import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/modules/motorista/domain/job_media.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_route_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_media.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';

import 'support.dart';

Map<String, dynamic> row(String kind, String path, {String mime = 'image/jpeg', int rotation = 0}) =>
    {'kind': kind, 'bucket': 'service-images', 'path': path, 'mime_type': mime, 'rotation': rotation};

void main() {
  late Directory dir;
  late FakeBackend backend;
  var now = DateTime.utc(2026, 12, 25, 10);

  setUp(() {
    dir = Directory.systemTemp.createTempSync('media_test_');
    backend = FakeBackend()..snap = snapshotJson(jobs: [jobJson('j1', kind: 'delivery')]);
    now = DateTime.utc(2026, 12, 25, 10);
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
      tracking: TrackingController(port: FakeTracker(), local: local, secrets: FakeSecrets()),
      permissions: FakePermissions(),
      location: FakeLocation(),
      photos: FakePhotos(dir),
      labels: LabelCache(Directory('${dir.path}/labels')),
      userId: 'user-1',
      org: 'org-1',
      notifier: FakeNotifier(),
      sessionExpired: (_) async {},
      clock: () => now,
    );
    await c.start();
    return c;
  }

  Widget app(Widget child) => MaterialApp(theme: buildTheme(Brightness.light), home: child);

  test('lê os grupos na ordem, reconhece vídeo e ignora grupo desconhecido', () async {
    backend.media = [
      row('payment_proof', 'p.jpg'),
      row('novo_grupo', 'x.jpg'),
      row('equipment', 'v.mp4', mime: 'video/mp4'),
      row('delivery_evidence', 'd.jpg', rotation: 90),
    ];
    final c = await build();
    final media = await c.stopMedia(c.journey!.stops.single);
    expect(media.map((m) => m.group), [MediaGroup.equipment, MediaGroup.delivery, MediaGroup.payment]);
    expect(media.first.isVideo, isTrue);
    expect(media[1].rotation, 90);
    c.dispose();
  });

  test('não repete a mesma origem e conserva fotos diferentes', () async {
    backend.media = [
      row('delivery_evidence', 'delivery.jpg'),
      row('delivery_evidence', 'delivery.jpg'),
      row('delivery_evidence', 'delivery2.jpg'),
    ];
    final c = await build();
    final media = await c.stopMedia(c.journey!.stops.single);
    expect(media.map((m) => m.path).toSet(), {'delivery.jpg', 'delivery2.jpg'});
    expect(media, hasLength(2));
    c.dispose();
  });

  test('a URL do arquivo é reaproveitada até perto de vencer e a falha não fica guardada', () async {
    final c = await build();
    const photo = JobMedia(group: MediaGroup.equipment, bucket: 'service-images', path: 'a.jpg');
    // Sem URL (arquivo indisponível): a próxima tentativa pede de novo.
    expect(await c.mediaUrl(photo), isNull);
    await Future<void>.delayed(Duration.zero);
    await c.mediaUrl(photo);
    expect(backend.mediaUrls, 2);
    await Future<void>.delayed(Duration.zero);
    backend.mediaUrl = 'https://exemplo.invalid/a.jpg';
    await c.mediaUrl(photo);
    await c.mediaUrl(photo);
    expect(backend.mediaUrls, 3);
    now = now.add(const Duration(minutes: 9));
    await c.mediaUrl(photo);
    expect(backend.mediaUrls, 4);
    c.dispose();
  });

  testWidgets('a parada abre as fotos por grupo; vídeo não é baixado para virar miniatura', (tester) async {
    tester.view.physicalSize = const Size(800, 2000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    backend.media = [row('equipment', 'v.mp4', mime: 'video/mp4'), row('label', 'e.jpg')];
    final c = (await tester.runAsync(build))!;
    await tester.pumpWidget(app(Scaffold(body: JourneyTab(controller: c))));
    await tester.pump();
    // Conta só o que a tela de fotos pede; a foto do mapa é baixada antes, em segundo plano.
    backend.mediaUrls = 0;
    await tester.tap(find.byTooltip('Fotos e vídeos'));
    await tester.pumpAndSettle();
    expect(find.byType(StopMediaPage), findsOneWidget);
    expect(find.text('Equipamento e sintoma'), findsOneWidget);
    expect(find.text('Etiqueta'), findsOneWidget);
    expect(backend.mediaUrls, 1);
    await tester.tap(find.byIcon(Icons.play_circle_outline_rounded));
    await tester.pumpAndSettle();
    expect(find.byType(MediaViewer), findsOneWidget);
    expect(tester.takeException(), isNull);
    c.dispose();
  });

  testWidgets('rota concluída usa check verde e miniatura de entrega', (tester) async {
    backend.snap = snapshotJson(jobs: [jobJson('j1', kind: 'delivery', status: 'delivered')]);
    backend.media = [row('label', 'label.jpg'), row('delivery_evidence', 'delivery.jpg')];
    final c = (await tester.runAsync(build))!;
    await tester.pumpWidget(app(JourneyRoutePage(controller: c)));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    final avatar = tester.widget<CircleAvatar>(find.byType(CircleAvatar).first);
    expect(avatar.backgroundColor, const Color(0xFF157347));
    expect(find.byType(JobMediaThumb), findsOneWidget);
    expect(find.textContaining('Evidência ·'), findsOneWidget);
    c.dispose();
  });

  testWidgets('parada sem fotos e sem internet mostram mensagens próprias', (tester) async {
    final c = (await tester.runAsync(build))!;
    final stop = c.journey!.stops.single;
    await tester.pumpWidget(app(StopMediaPage(controller: c, stop: stop)));
    await tester.pumpAndSettle();
    expect(find.text('Nenhuma foto ou vídeo nesta parada.'), findsOneWidget);

    backend.offline = true;
    await tester.pumpWidget(app(StopMediaPage(key: const ValueKey('offline'), controller: c, stop: stop)));
    await tester.pumpAndSettle();
    expect(find.textContaining('Confira a internet'), findsOneWidget);

    backend.offline = false;
    backend.media = [row('label', 'e.jpg')];
    await tester.tap(find.text('Tentar novamente'));
    await tester.pumpAndSettle();
    expect(find.text('Etiqueta'), findsOneWidget);
    c.dispose();
  });
}
