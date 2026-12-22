import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';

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
  int begun = 0;
  int finished = 0;
  int enrolled = 0;
  bool trackerValid = true;
  Completer<void>? snapshotGate;
  final StreamController<bool> auth = StreamController<bool>.broadcast();

  void _net() {
    if (offline) throw const SocketException('offline');
  }

  @override
  String? get userId => uid;
  @override
  bool get signedIn => uid != null;
  @override
  Future<void> login(String username, String password) async => uid = 'user-1';
  @override
  Future<void> logout() async {
    if (offline && failLogout) throw const SocketException('offline');
    uid = null;
  }

  bool failLogout = false;
  @override
  Future<Json> access(String? preferredOrganization) async {
    _net();
    return {
      'activeOrganization': {'organization_id': 'org-1', 'organization_name': 'Empresa'},
      'employee': {'full_name': 'João Silva', 'is_active': true},
      'organizations': [
        {'organization_id': 'org-1', 'organization_name': 'Empresa'},
      ],
      'pendingTerms': [],
    };
  }

  @override
  Future<void> acceptTerm(String org, Json term) async {}
  @override
  Future<Json?> snapshot(String org) async {
    _net();
    await snapshotGate?.future;
    return snap;
  }

  @override
  Future<String?> signedLabelUrl(String path) async => null;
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

  @override
  Future<void> beginJourney(String org, String shift) async {
    _net();
    begun++;
    snap = snapshotJson(started: true, jobs: rows(snap?['jobs']));
  }

  @override
  Future<void> finishJourney(String org, String shift, String notes) async {
    _net();
    finished++;
    snap = null;
  }

  @override
  Future<Json> history(String org, int page) async => {'rows': <Json>[], 'total': 0};
  @override
  Future<Json> historyDetail(String org, String shift) async => {};
  @override
  Future<List<Json>> expenses(String org, String shift) async => [];

  @override
  Future<void> run(PendingOp op) async {
    _net();
    if (runError != null) throw runError!;
    if (applied.contains(op.id)) return; // idempotência do servidor
    applied.add(op.id);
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
  Stream<bool> get signedInChanges => auth.stream;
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

  @override
  Future<bool> isTracking() async => tracking;
  @override
  Future<void> configure(String deviceId) async => device = deviceId;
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
  Future<bool> sendFix() async => fixOk;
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
  @override
  Future<void> openSettings() async {}
  @override
  Future<void> requestBackground() async {}
  @override
  Future<void> requestBatteryExemption() async {}
  @override
  Future<void> requestLocation() async {}
  @override
  Future<void> requestNotifications() async {}
}

class FakeLocation implements LocationPort {
  LocationFix? fix = LocationFix(latitude: -23.5, longitude: -46.6, accuracy: 8, at: DateTime.utc(2026, 12, 22, 12));
  @override
  Future<LocationFix?> current() async => fix;
}

class FakePhotos implements PhotoPort {
  FakePhotos(this.dir);
  final Directory dir;
  int count = 0;
  @override
  Future<String?> capture() async {
    final file = File('${dir.path}/shot_${count++}.jpg');
    await file.writeAsBytes(Uint8List.fromList([1, 2, 3]));
    return file.path;
  }
}

class FakeUpdates implements UpdatePort {
  UpdateInfo? info;
  @override
  Future<UpdateInfo?> latest() async => info;
}

/// Evita erro de canal em testes que tocam em PlatformException.
PlatformException platformError(String message) => PlatformException(code: 'x', message: message);
