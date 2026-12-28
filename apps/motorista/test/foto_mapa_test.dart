import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/outbox_store.dart';
import 'package:motorista_union/modules/motorista/application/sync_engine.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';

import 'support.dart';

/// Sem `testWidgets`: o download usa HTTP de verdade contra um servidor local.
void main() {
  late Directory dir;
  late HttpServer server;

  setUp(() async {
    dir = Directory.systemTemp.createTempSync('foto_mapa_');
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      request.response.add([1, 2, 3]);
      await request.response.close();
    });
  });

  tearDown(() async {
    await server.close(force: true);
    try {
      dir.deleteSync(recursive: true);
    } on FileSystemException {
      // Windows pode segurar a pasta por um instante.
    }
  });

  Future<MotoristaController> build(FakeBackend backend) async {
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
    );
    await c.start();
    return c;
  }

  Future<void> wait(bool Function() ready) async {
    for (var i = 0; i < 100 && !ready(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
  }

  Map<String, dynamic> media(String kind, String path, {String mime = 'image/jpeg'}) =>
      {'kind': kind, 'bucket': 'service-images', 'path': path, 'mime_type': mime};

  for (final (title, kind, status, rows) in [
    ('entrega concluída usa a etiqueta', 'delivery', 'delivered', [media('equipment', 'eq.jpg'), media('label', 'et.jpg')]),
    ('coleta sem etiqueta usa a foto do equipamento', 'pickup', 'assigned', [
      media('equipment', 'video.mp4', mime: 'video/mp4'),
      media('equipment', 'eq.jpg'),
    ]),
  ]) {
    test(title, () async {
      final backend = FakeBackend()
        ..snap = snapshotJson(started: true, jobs: [jobJson('j1', kind: kind, status: status)])
        ..media = rows
        ..mediaUrl = 'http://127.0.0.1:${server.port}/foto';
      final c = await build(backend);
      final stop = c.journey!.stops.single;
      expect(stop.labelPath, isNull);
      await wait(() => c.labelFile(stop) != null);
      expect(c.labelFile(stop)?.readAsBytesSync(), [1, 2, 3]);
      expect(backend.mediaUrls, 1);
      c.dispose();
    });
  }
}
