import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/core/push/push_controller.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/background_push.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';

class FakeTransport implements PushTransport {
  bool configured = true;
  String? current = 'token-um';
  PushMessage? launch;
  bool forgotten = false;
  final refresh = StreamController<String>.broadcast();
  final foreground = StreamController<PushMessage>.broadcast();
  final taps = StreamController<PushMessage>.broadcast();

  @override
  Future<bool> initialize() async => configured;
  @override
  Future<String?> token() async => current;
  @override
  Stream<String> get tokenRefresh => refresh.stream;
  @override
  Stream<PushMessage> get received => foreground.stream;
  @override
  Stream<PushMessage> get opened => taps.stream;
  @override
  Future<PushMessage?> launched() async => launch;
  @override
  Future<void> requestPermission() async {}
  @override
  Future<void> forget() async => forgotten = true;
}

class FakePushBackend implements PushBackend {
  final registered = <(String, String)>[];
  final unregistered = <String>[];
  bool offline = false;

  @override
  Future<void> register(String installationId, String token, String appVersion) async {
    if (offline) throw const SocketException('sem rede');
    registered.add((installationId, token));
  }

  @override
  Future<void> unregister(String installationId) async => unregistered.add(installationId);
  @override
  Future<Map<String, bool>> preferences() async => {};
  @override
  Future<void> setPreference(String category, bool enabled) async {}
}

class _Tracker implements TrackerPort {
  int stops = 0;
  @override
  Future<void> stop() async => stops++;
  @override
  Future<bool> isTracking() async => true;
  @override
  Future<void> configure(String deviceId, TrackingSettings settings) async {}
  @override
  Future<void> update(String deviceId, TrackingSettings settings) async {}
  @override
  Future<void> start() async {}
  @override
  Future<bool> sendFix() async => true;
}

Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  late Directory dir;
  late MemoryLocalStore local;
  late FakeTransport transport;
  late FakePushBackend backend;
  String? user = 'u1';

  PushController controller() =>
      PushController(transport: transport, backend: backend, local: local, userId: () => user);

  setUp(() {
    dir = Directory.systemTemp.createTempSync('push');
    local = MemoryLocalStore(dir);
    transport = FakeTransport();
    backend = FakePushBackend();
    user = 'u1';
  });
  tearDown(() => dir.deleteSync(recursive: true));

  test('registra uma vez, repete quando o token muda e mantém o mesmo aparelho', () async {
    final push = controller();
    await push.start();
    await push.register();
    expect(backend.registered.length, 1);
    transport.current = 'token-dois';
    transport.refresh.add('token-dois');
    await settle();
    expect(backend.registered.map((r) => r.$2), ['token-um', 'token-dois']);
    expect(backend.registered.map((r) => r.$1).toSet().length, 1);
  });

  test('sem conta não registra; sem rede tenta de novo depois', () async {
    user = null;
    final push = controller();
    await push.start();
    expect(backend.registered, isEmpty);
    user = 'u1';
    backend.offline = true;
    await push.register();
    backend.offline = false;
    await push.register();
    expect(backend.registered.length, 1);
  });

  test('saída desregistra, invalida o token e o próximo login registra outra vez', () async {
    final push = controller();
    await push.start();
    await push.signOut();
    expect(backend.unregistered.length, 1);
    expect(transport.forgotten, isTrue);
    // O Firebase emite um token novo ao apagar o antigo: ele não volta para a conta que saiu.
    transport.current = 'token-dois';
    transport.refresh.add('token-dois');
    await settle();
    expect(backend.registered.length, 1);
    user = 'u2';
    push.resume();
    await push.register();
    expect(backend.registered.length, 2);
    expect(push.registered, isTrue);
  });

  test('sessão expirada com o app fechado: o token antigo é invalidado na abertura', () async {
    await controller().start();
    transport.forgotten = false;
    user = null;
    await controller().start();
    expect(transport.forgotten, isTrue);
    transport.forgotten = false;
    await controller().start();
    expect(transport.forgotten, isFalse, reason: 'uma vez só');
  });

  test('registro que falha não conta como registrado (o aviso local continua valendo)', () async {
    backend.offline = true;
    final push = controller();
    await push.start();
    expect(push.available, isTrue);
    expect(push.registered, isFalse);
  });

  test('sem configuração do Firebase o aplicativo segue sem push', () async {
    transport.configured = false;
    final push = controller();
    await push.start();
    await push.register();
    await push.signOut();
    expect(push.available, isFalse);
    expect(backend.registered, isEmpty);
    expect(backend.unregistered, isEmpty);
  });

  test('deep link: toque que abriu o app e toque em segundo plano ficam pendentes até tratar', () async {
    transport.launch = const PushMessage({'module': 'motorista', 'org': 'o1', 'shift_id': 's1'});
    final push = controller();
    await push.start();
    expect(push.pendingLink?.module, 'motorista');
    expect(push.pendingLink?.data['shift_id'], 's1');
    push.consumeLink();
    expect(push.pendingLink, isNull);
    transport.taps.add(PushMessage.from({'module': 'motorista', 'org': 'o2'}));
    await settle();
    expect(push.pendingLink?.organizationId, 'o2');
  });

  test('jornada encerrada em segundo plano desliga só o GPS daquela jornada', () async {
    final tracker = _Tracker();
    Future<void> intent() => local.write(trackingIntentFile, {'active': true, 'shift_id': 's1', 'user_id': 'u1'});
    await intent();
    await motoristaBackgroundPush(const PushMessage({'event': 'journey_closed', 'shift_id': 'outra'}), store: local, tracker: tracker);
    await motoristaBackgroundPush(const PushMessage({'event': 'job_changed', 'shift_id': 's1'}), store: local, tracker: tracker);
    expect(tracker.stops, 0);
    await motoristaBackgroundPush(const PushMessage({'event': 'journey_closed', 'shift_id': 's1'}), store: local, tracker: tracker);
    expect(tracker.stops, 1);
    expect((await local.read(trackingIntentFile))?['active'], false);
  });
}
