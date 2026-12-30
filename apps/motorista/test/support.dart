import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';

Json jobJson(
  String id, {
  String kind = 'pickup',
  String status = 'assigned',
  String address = 'Rua A, 10 - Centro',
  bool released = true,
  String? orderNumber,
  Json? extra,
}) => {
  'id': id,
  'kind': kind,
  'status': status,
  'address': address,
  'order_number': orderNumber ?? '${id.hashCode.abs() % 1000}',
  'released': released,
  'customer_name': 'Cliente $id',
  'equipment': {'type': 'TV', 'brand': 'LG', 'model': 'X'},
  ...?extra,
};

Json snapshotJson({bool started = false, List<Json>? jobs, String provider = 'traccar_client', List<String>? plan}) => {
  'shift': {'id': 'shift-1', 'start_pending': !started, 'started_at': started ? '2026-12-22T11:00:00Z' : null},
  'vehicle': {'name': 'Fiorino', 'plate': 'ABC1D23'},
  'tracker': {'id': 'tr-1', 'provider': provider},
  'plan': {
    'stops': [for (final id in plan ?? const <String>[]) {'id': id}],
  },
  'jobs': jobs ?? [jobJson('j1')],
  'server_time': '2026-12-22T12:00:00Z',
};

class FakeBackend implements DriverBackend {
  FakeBackend();
  String? uid = 'user-1';
  Json? snap;
  bool offline = false;
  Object? runError;
  final List<String> ran = [];
  final Set<String> applied = {};

  /// Recebimentos enviados com a confirmação.
  final List<Json> payments = [];
  int begun = 0;
  int finished = 0;
  int enrolled = 0;
  bool trackerValid = true;
  Completer<void>? snapshotGate;
  Object? snapshotError;

  void _net() {
    if (offline) throw const SocketException('offline');
  }

  @override
  String? get userId => uid;
  bool linked = true;
  @override
  Future<bool> isLinkedDriver(String org) async {
    _net();
    return linked;
  }

  @override
  Future<Json?> snapshot(String org) async {
    _net();
    if (snapshotError case final error?) throw error;
    await snapshotGate?.future;
    return snap;
  }

  /// Ganhos devolvidos pelo servidor; `null` é um servidor sem a consulta.
  Json? earningsData;
  Json? journeyEarningsData;
  @override
  Future<Json?> earnings(String org) async {
    _net();
    return earningsData;
  }

  @override
  Future<Json?> journeyEarnings(String org, String shift) async {
    _net();
    return journeyEarningsData;
  }

  @override
  Future<String?> signedLabelUrl(String path) async => null;
  List<Json> media = [];
  int mediaUrls = 0;
  String? mediaUrl;
  @override
  Future<List<Json>> jobMedia(String org, String job) async {
    _net();
    return media;
  }

  @override
  Future<String?> signedMediaUrl(String bucket, String path) async {
    _net();
    mediaUrls++;
    return mediaUrl;
  }

  @override
  bool receiptsSupported = true;
  @override
  Future<String?> signedReceiptUrl(String path) async => mediaUrl;

  List<Json> incidentRows = [];
  @override
  Future<List<Json>> incidents(String org, List<String> jobs) async {
    _net();
    return [for (final row in incidentRows) if (jobs.contains(row['job_id'])) row];
  }

  @override
  Future<void> reportIncident(String org, String job, String category, String description) async {
    _net();
    incidentRows = [
      {'job_id': job, 'category': category, 'description': description, 'created_at': '2026-12-22T12:00:00Z'},
      ...incidentRows,
    ];
  }

  Json? extras;
  Json? profile;
  @override
  Future<Json?> profileSummary(String org) async {
    _net();
    return profile;
  }

  @override
  Future<Json?> historyExtras(String org, String shift) async {
    _net();
    return extras;
  }

  @override
  Future<bool> verifyTracker(String org, String shift, String identifier) async {
    _net();
    return trackerValid;
  }

  @override
  Future<String> enrollTracker(String org, String shift) async {
    _net();
    enrolled++;
    trackerValid = true;
    return 'UW-test-$enrolled';
  }

  LocationFix? startedAt;
  Object? startError;
  /// Simula a resposta perdida: a jornada inicia no servidor, mas o aplicativo recebe erro.
  bool startResponseLost = false;
  Json settings = {};
  final List<Json> statuses = [];

  @override
  Future<void> startJourney(String org, String shift, LocationFix fix) async {
    _net();
    if (startError != null) throw startError!;
    begun++;
    startedAt = fix;
    snap = snapshotJson(started: true, jobs: rows(snap?['jobs']));
    if (startResponseLost) throw const SocketException('lost');
  }

  @override
  Future<Json> trackingSettings(String org) async {
    _net();
    return settings;
  }

  @override
  Future<void> reportDeviceStatus(String org, String shift, Json status) async {
    _net();
    statuses.add(status);
  }

  @override
  Future<void> finishJourney(String org, String shift, String notes) async {
    _net();
    finished++;
    snap = null;
  }

  @override
  Future<Json> history(String org, int page) async => {'rows': historyRows, 'total': historyRows.length};
  List<Json> historyRows = [];
  Json detail = {};
  @override
  Future<Json> historyDetail(String org, String shift) async => detail;
  List<Json> expenseRows = [];
  @override
  Future<List<Json>> expenses(String org, String shift) async => expenseRows;

  @override
  Future<void> run(PendingOp op) async {
    _net();
    if (runError != null) throw runError!;
    if (applied.contains(op.id)) return; // idempotência do servidor
    applied.add(op.id);
    if (op.paymentInfo != null) payments.add(op.paymentInfo!);
    ran.add('${op.kind.name}:${op.jobId ?? '-'}');
    final jobs = rows(snap?['jobs']);
    for (final job in jobs) {
      if (job['id'] != op.jobId) continue;
      switch (op.kind) {
        case OpKind.displacement:
          job['status'] = job['kind'] == 'delivery' ? 'loaded' : job['status'];
          job['displacement_at'] = '2026-12-22T12:01:00Z';
        case OpKind.arrive:
          job['status'] = 'arrived';
        case OpKind.confirm:
          job['status'] = job['kind'] == 'delivery' ? 'delivered' : 'collected';
        case OpKind.expense:
        case OpKind.syncEvidence:
          break;
      }
    }
    if (snap != null) snap = {...snap!, 'jobs': jobs};
  }

  @override
  VoidCallback listenChanges(String org, String shift, VoidCallback onChange) => () {};
}

class FakeTracker implements TrackerPort {
  bool tracking = false;
  int starts = 0;
  int stops = 0;
  String? device;
  bool fixOk = true;
  Object? startError;
  int fixes = 0;
  TrackingSettings? settings;
  int updates = 0;

  @override
  Future<bool> isTracking() async => tracking;
  @override
  Future<void> configure(String deviceId, TrackingSettings value) async {
    device = deviceId;
    settings = value;
  }

  @override
  Future<void> update(String deviceId, TrackingSettings value) async {
    updates++;
    settings = value;
  }

  @override
  Future<void> start() async {
    if (startError != null) throw startError!;
    tracking = true;
    starts++;
  }

  @override
  Future<void> stop() async {
    tracking = false;
    stops++;
  }

  @override
  Future<bool> sendFix() async {
    fixes++;
    return fixOk;
  }
}

class FakeSecrets implements SecretStore {
  final Map<String, String> data = {};
  @override
  Future<String?> read(String key) async => data[key];
  @override
  Future<void> write(String key, String value) async => data[key] = value;
  @override
  Future<void> delete(String key) async => data.remove(key);
}

class FakePermissions implements PermissionPort {
  PermissionReport report = const PermissionReport(
    serviceEnabled: true,
    location: true,
    background: true,
    notifications: true,
    batteryUnrestricted: true,
  );
  @override
  Future<PermissionReport> check() async => report;
  final List<String> requested = [];
  bool blocked = false;
  @override
  Future<void> openSettings() async => requested.add('settings');
  @override
  Future<void> openLocationSettings() async => requested.add('gps');
  Future<bool> _ask(String id) async {
    requested.add(id);
    return blocked;
  }

  @override
  Future<bool> requestBackground() => _ask('background');
  @override
  Future<bool> requestActivity() => _ask('activity');
  @override
  Future<bool> requestBatteryExemption() => _ask('battery');
  @override
  Future<bool> requestLocation() => _ask('location');
  @override
  Future<bool> requestNotifications() => _ask('notifications');
}

class FakeLocation implements LocationPort {
  LocationFix? fix = LocationFix(latitude: -23.5, longitude: -46.6, accuracy: 8, at: DateTime.utc(2026, 12, 22, 12));
  String? freshError;
  @override
  Future<LocationFix?> current() async => fix;
  int probes = 0;
  @override
  Future<LocationFix?> lastKnown() async => fix;
  @override
  Future<LocationFix?> probe() async {
    probes++;
    return fix;
  }
  @override
  Future<LocationFix> fresh({required int maxAccuracyMeters}) async {
    if (freshError != null) throw StateError(freshError!);
    return fix!;
  }
}

class FakeNotifier implements NotifierPort {
  final List<String> shown = [];
  @override
  Future<void> show(String title, String body) async => shown.add('$title|$body');
}

class FakePhotos implements PhotoPort {
  FakePhotos(this.dir);
  final Directory dir;
  int count = 0;
  @override
  Future<String?> capture() async {
    final file = File('${dir.path}/shot_${count++}.jpg');
    await file.writeAsBytes(Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 2, 3]));
    return file.path;
  }

  @override
  Future<String?> captureVideo() async {
    final file = File('${dir.path}/clip_${count++}.mp4');
    await file.writeAsBytes(Uint8List.fromList([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]));
    return file.path;
  }

  /// Caminhos devolvidos pelo seletor de galeria e pelo gerenciador de arquivos.
  List<String> gallery = [];
  List<String> files = [];
  Duration? duration = const Duration(seconds: 12);

  @override
  Future<List<String>> pickFromGallery({required bool videos}) async => gallery;
  @override
  Future<List<String>> pickFromFiles({required bool videos}) async => files;
  @override
  Future<Duration?> videoDuration(String path) async => duration;
}

/// Evita erro de canal em testes que tocam em PlatformException.
PlatformException platformError(String message) => PlatformException(code: 'x', message: message);
