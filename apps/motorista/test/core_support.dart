import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/auth/access.dart';
import 'package:motorista_union/core/auth/auth_backend.dart';
import 'package:motorista_union/core/modules/app_module.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

/// Resposta do servidor para o acesso de um funcionário.
Json accessJson({
  String org = 'org-1',
  String orgName = 'Empresa Um',
  List<String> permissions = const ['field_tracking.share'],
  List<String> modules = const ['field_tracking'],
  List<Json>? organizations,
  List<Json> terms = const [],
  bool allowed = true,
  bool active = true,
  Json? window,
}) => {
  'activeOrganization': {'organization_id': org, 'organization_name': orgName},
  'employee': {'full_name': 'João Silva', 'is_active': active},
  'organizations': organizations ??
      [
        {'organization_id': org, 'organization_name': orgName},
      ],
  'permissions': permissions,
  'modules': modules,
  'pendingTerms': terms,
  'accessWindow': window ?? {'allowed': allowed, 'restricted': false},
};

class FakeAuthBackend implements AuthBackend {
  String? uid;
  bool offline = false;
  bool failLogout = false;
  Object? accessError;
  final Map<String, Json> byOrg = {};
  Json defaultAccess = accessJson();
  final List<String?> requestedOrgs = [];
  List<String> log = [];
  final StreamController<bool> auth = StreamController<bool>.broadcast();
  VoidCallback? _signal;
  int loads = 0;

  @override
  String? get userId => uid;
  @override
  bool get signedIn => uid != null;

  @override
  Future<void> login(String username, String password) async {
    if (offline) throw const SocketException('offline');
    if (password == 'errada') throw StateError('Usuário ou senha inválidos, ou acesso indisponível.');
    uid = 'user-1';
  }

  @override
  Future<void> logout() async {
    log.add('backend.logout');
    if (failLogout) throw const SocketException('offline');
    uid = null;
  }

  @override
  Future<Json> loadAccess(String? preferredOrganization) async {
    loads++;
    requestedOrgs.add(preferredOrganization);
    if (accessError != null) throw accessError!;
    if (offline) throw const SocketException('offline');
    return byOrg[preferredOrganization] ?? defaultAccess;
  }

  @override
  Future<void> acceptTerm(String org, Json term) async {
    defaultAccess = {...defaultAccess, 'pendingTerms': <Json>[]};
  }

  List<Json> logos = [];
  @override
  Future<List<Json>> organizationLogos() async {
    if (offline) throw const SocketException('offline');
    return logos;
  }

  @override
  Stream<bool> get signedInChanges => auth.stream;

  @override
  VoidCallback listenAccessChanges(String userId, VoidCallback onChange) {
    _signal = onChange;
    log.add('listen');
    return () {
      _signal = null;
      log.add('unlisten');
    };
  }

  bool get listening => _signal != null;
  void signalAccessChange() => _signal?.call();
}

class FakeModuleRuntime implements ModuleRuntime {
  FakeModuleRuntime(this.name, this.log, {this.blocker, this.warning, this.notice});
  final String name;
  final List<String> log;
  String? notice;
  String? blocker;
  String? warning;
  bool started = false;
  bool shut = false;
  bool? foreground;

  @override
  Future<void> start() async {
    started = true;
    log.add('$name.start');
  }

  @override
  void setForeground(bool value) => foreground = value;
  @override
  String? switchBlocker() => blocker;
  @override
  String? logoutWarning() => warning;
  @override
  String? updateNotice() => notice;
  @override
  Future<void> prepareForUpdate() async => log.add('$name.prepare');
  @override
  Widget buildHome(BuildContext context) => Scaffold(body: Center(child: Text('Tela $name')));
  @override
  Future<void> shutdown() async {
    shut = true;
    log.add('$name.shutdown');
  }
}

/// Módulo de teste. `permission`/`orgModule` definem quem pode abri-lo.
AppModule fakeModule(
  String id,
  List<String> log, {
  String? permission,
  String? orgModule,
  bool background = false,
  Future<ModuleVerdict> Function(AccessSnapshot)? verify,
  List<FakeModuleRuntime>? created,
  String? blocker,
  String? warning,
}) => AppModule(
  id: id,
  name: 'Módulo $id',
  icon: Icons.apps,
  description: 'Descrição $id',
  initialRoute: '/$id',
  state: ModuleState.implemented,
  requiredPermissions: {?permission},
  requiredOrgModules: {?orgModule},
  background: background,
  verify: verify,
  create: (context) {
    final runtime = FakeModuleRuntime(id, log, blocker: blocker, warning: warning);
    created?.add(runtime);
    return runtime;
  },
);

/// Um erro de autenticação do servidor.
AuthException authError() => const AuthException('jwt expired', statusCode: '401');
