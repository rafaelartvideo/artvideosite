import 'dart:async';

import 'package:flutter/foundation.dart' show VoidCallback;
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

import 'package:motorista_union/core/realtime/realtime_hub.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Contrato da autenticação central (permite testar a sessão sem rede).
abstract class AuthBackend {
  String? get userId;
  bool get signedIn;
  Future<void> login(String username, String password);
  Future<void> logout();

  /// Empresa ativa, empresas do usuário, módulos, permissões, termos e horário de acesso.
  /// O resultado já inclui `accessWindow`.
  Future<Json> loadAccess(String? preferredOrganization);
  Future<void> acceptTerm(String org, Json term);

  /// Logos das empresas do usuário (somente arquivos do bucket público de ativos).
  Future<List<Json>> organizationLogos();

  /// Emite `false` quando a sessão deixa de existir (saída ou token inválido).
  Stream<bool> get signedInChanges;

  /// Sinal de que o gestor mudou o horário ou o acesso deste usuário (tempo real).
  /// Devolve a função que cancela a assinatura.
  VoidCallback listenAccessChanges(String userId, VoidCallback onChange);
}

/// Autenticação e acesso pelo mesmo Supabase do CRM: mesmo login, mesmas permissões, mesmo horário.
class SupabaseAuthBackend implements AuthBackend {
  SupabaseAuthBackend(this.db, this.realtime);
  final SupabaseClient db;
  final RealtimeHub realtime;

  static const _timeout = Duration(seconds: 25);

  @override
  String? get userId => db.auth.currentUser?.id;
  @override
  bool get signedIn => db.auth.currentUser != null;

  Future<dynamic> _rpc(String name, [Json? params]) async => await db.rpc(name, params: params).timeout(_timeout);

  @override
  Future<void> login(String username, String password) async {
    final result = await db.functions
        .invoke('username-auth', body: {'action': 'login', 'username': username.trim().toLowerCase(), 'password': password})
        .timeout(_timeout);
    final refresh = asJson(result.data)['refresh_token'];
    if (refresh == null) throw StateError('Usuário ou senha inválidos, ou acesso indisponível.');
    await db.auth.setSession(refresh as String);
    unawaited(_audit('login'));
  }

  @override
  Future<void> logout() async {
    try {
      await _audit('logout').timeout(const Duration(seconds: 5));
    } catch (_) {
      // O registro é um complemento: sem rede, a saída continua.
    }
    try {
      await db.auth.signOut();
    } catch (_) {
      // Sem rede ou token já inválido: a sessão local é apagada de qualquer forma.
      await db.auth.signOut(scope: SignOutScope.local);
    }
  }

  Future<void> _audit(String action) async {
    try {
      await _rpc('record_user_auth_activity', {'p_action': action});
    } catch (_) {
      // Auditoria não bloqueia entrada nem saída.
    }
  }

  @override
  Future<Json> loadAccess(String? preferredOrganization) async {
    final data = asJson(await _rpc('load_auth_access_v1', {'p_preferred_organization_id': preferredOrganization}));
    final org = str(asJson(data['activeOrganization'])['organization_id']);
    if (org.isEmpty || data.containsKey('accessWindow')) return data;
    return {...data, 'accessWindow': asJson(await _rpc('check_my_employee_crm_access_hours_v2', {'p_organization_id': org}))};
  }

  @override
  Future<void> acceptTerm(String org, Json term) async {
    await _rpc('accept_organization_term_v1', {
      'p_organization_id': org,
      'p_term_id': term['id'],
      'p_term_version': term['version'],
    });
  }

  @override
  Future<List<Json>> organizationLogos() async => rows(await _rpc('app_organization_branding_v1'));

  @override
  Stream<bool> get signedInChanges => db.auth.onAuthStateChange.map((state) => state.session != null);

  @override
  VoidCallback listenAccessChanges(String userId, VoidCallback onChange) => realtime.listen(
    channel: 'access-schedule:$userId',
    table: 'employee_crm_access_revision',
    column: 'user_id',
    value: userId,
    onChange: onChange,
  );
}
