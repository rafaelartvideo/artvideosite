import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;
import 'package:uuid/uuid.dart';

import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';

const _uuid = Uuid();

/// Nome determinístico da foto: o reenvio da mesma operação grava o mesmo arquivo (sem duplicar).
String evidencePath(String org, String job, String user, String opId, int index) =>
    '$org/$job/$user/photo-${_uuid.v5(Namespace.url.value, '$opId:$index')}.jpg';

/// Contrato usado pelo aplicativo (permite testar o controlador sem rede).
abstract class DriverBackend {
  String? get userId;
  bool get signedIn;
  Future<void> login(String username, String password);
  Future<void> logout();
  Future<Json> access(String? preferredOrganization);
  Future<void> acceptTerm(String org, Json term);
  Future<Json?> snapshot(String org);
  Future<String?> signedLabelUrl(String path);
  Future<bool> verifyTracker(String org, String shift, String identifier);
  Future<String> enrollTracker(String org, String shift);
  Future<void> beginJourney(String org, String shift);
  Future<void> finishJourney(String org, String shift, String notes);
  Future<Json> history(String org, int page);
  Future<Json> historyDetail(String org, String shift);
  Future<List<Json>> expenses(String org, String shift);
  Future<void> run(PendingOp op);

  /// Emite `false` quando a sessão deixa de existir (saída ou token inválido).
  Stream<bool> get signedInChanges;

  /// Avisa mudanças nas operações/jornada em tempo real; devolve a função que cancela.
  VoidCallback listenChanges(String org, String shift, VoidCallback onChange);
}

/// Acesso ao Supabase do Union World. Toda a segurança (empresa, jornada própria, regras de
/// OS) é aplicada pelo banco; o aplicativo só chama RPCs e políticas já existentes.
class DriverApi implements DriverBackend {
  DriverApi(this.db);
  final SupabaseClient db;

  static const _timeout = Duration(seconds: 25);

  @override
  String? get userId => db.auth.currentUser?.id;
  @override
  bool get signedIn => db.auth.currentUser != null;

  Future<dynamic> _rpc(String name, [Json? params]) async =>
      await db.rpc(name, params: params).timeout(_timeout);

  // ── Sessão e acesso ───────────────────────────────────────────────────────────────────
  @override
  Future<void> login(String username, String password) async {
    final result = await db.functions
        .invoke(
          'username-auth',
          body: {'action': 'login', 'username': username.trim().toLowerCase(), 'password': password},
        )
        .timeout(_timeout);
    final data = asJson(result.data);
    final refresh = data['refresh_token'];
    if (refresh == null) throw StateError('Usuário ou senha inválidos, ou acesso indisponível.');
    await db.auth.setSession(refresh as String);
    unawaited(audit('login'));
  }

  @override
  Future<void> logout() async {
    try {
      await audit('logout').timeout(const Duration(seconds: 5));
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

  Future<void> audit(String action) async {
    try {
      await _rpc('record_user_auth_activity', {'p_action': action});
    } catch (_) {
      // Auditoria não bloqueia entrada nem saída.
    }
  }

  /// Empresa ativa, permissões, termos pendentes e horário de acesso do motorista.
  @override
  Future<Json> access(String? preferredOrganization) async {
    final data = asJson(await _rpc('load_auth_access_v1', {'p_preferred_organization_id': preferredOrganization}));
    final org = str(asJson(data['activeOrganization'])['organization_id']);
    final permissions = data['permissions'];
    final modules = data['modules'];
    if (org.isEmpty ||
        asJson(data['employee'])['is_active'] != true ||
        permissions is! List ||
        !permissions.contains('field_tracking.share') ||
        modules is! List ||
        !modules.contains('field_tracking')) {
      throw StateError('Acesso ao aplicativo do motorista não habilitado.');
    }
    final window = data.containsKey('accessWindow')
        ? asJson(data['accessWindow'])
        : asJson(await _rpc('check_my_employee_crm_access_hours_v2', {'p_organization_id': org}));
    if (await _rpc('is_my_logistics_driver_v1', {'p_organization_id': org}) != true) {
      throw StateError('Motorista não vinculado a esta empresa.');
    }
    if (window['allowed'] != true) throw StateError('Fora do horário de acesso autorizado.');
    return data;
  }

  @override
  Future<void> acceptTerm(String org, Json term) async {
    await _rpc('accept_organization_term_v1', {
      'p_organization_id': org,
      'p_term_id': term['id'],
      'p_term_version': term['version'],
    });
  }

  // ── Jornada ───────────────────────────────────────────────────────────────────────────
  /// Jornada aberta do motorista, com paradas, rota e equipamentos; `null` quando não há.
  @override
  Future<Json?> snapshot(String org) async {
    final value = await _rpc('driver_app_snapshot_v1', {'p_org': org});
    return value == null ? null : asJson(value);
  }

  @override
  Future<String?> signedLabelUrl(String path) async {
    try {
      return await db.storage.from('service-images').createSignedUrl(path, 600);
    } on StorageException {
      return null;
    }
  }

  @override
  Future<bool> verifyTracker(String org, String shift, String identifier) async =>
      await _rpc('verify_driver_mobile_tracker_v1', {'p_org': org, 'p_shift': shift, 'p_identifier': identifier}) == true;

  /// Credencial do rastreador da jornada (gerada no servidor, nunca digitada).
  @override
  Future<String> enrollTracker(String org, String shift) async {
    final value = await _rpc('driver_enroll_app_tracker_v1', {'p_org': org, 'p_shift': shift});
    if (value is! String || value.isEmpty) throw StateError('Não foi possível vincular o GPS do aplicativo.');
    return value;
  }

  @override
  Future<void> beginJourney(String org, String shift) async {
    await _rpc('driver_begin_journey_v2', {
      'p_org': org,
      'p_shift': shift,
      'p_lat': null,
      'p_lon': null,
      'p_accuracy': null,
      'p_recorded': null,
    });
  }

  @override
  Future<void> finishJourney(String org, String shift, String notes) async {
    try {
      await _rpc('driver_finish_own_shift', {
        'p_org': org,
        'p_shift': shift,
        'p_final': null,
        'p_cargo': true,
        'p_notes': notes,
      });
    } on PostgrestException catch (e) {
      // Reenvio após resposta perdida: a jornada já foi encerrada.
      if (!e.message.contains('já encerrada')) rethrow;
    }
  }

  @override
  Future<Json> history(String org, int page) async =>
      asJson(await _rpc('logistics_closed_history', {'p_org': org, 'p_page': page}));

  @override
  Future<Json> historyDetail(String org, String shift) async =>
      asJson(await _rpc('logistics_closed_detail', {'p_org': org, 'p_shift': shift, 'p_driver_only': true}));

  @override
  Future<List<Json>> expenses(String org, String shift) async => rows(
    await db
        .from('logistics_expenses')
        .select('id,category,amount,description,liters,created_at')
        .eq('organization_id', org)
        .eq('shift_id', shift)
        .order('created_at', ascending: false)
        .limit(200)
        .timeout(_timeout),
  );

  @override
  Stream<bool> get signedInChanges => db.auth.onAuthStateChange.map((state) => state.session != null);

  @override
  VoidCallback listenChanges(String org, String shift, VoidCallback onChange) {
    final channel = db.channel('driver-journey:$shift');
    channel
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'logistics_jobs',
          filter: PostgresChangeFilter(type: PostgresChangeFilterType.eq, column: 'shift_id', value: shift),
          callback: (_) => onChange(),
        )
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'logistics_shifts',
          filter: PostgresChangeFilter(type: PostgresChangeFilterType.eq, column: 'id', value: shift),
          callback: (_) => onChange(),
        )
        .subscribe();
    return () => unawaited(db.removeChannel(channel));
  }

  // ── Execução das operações da fila ────────────────────────────────────────────────────
  /// Executa uma operação. Idempotente: pode ser repetida após falha de rede em qualquer ponto.
  @override
  Future<void> run(PendingOp op) async {
    final user = userId;
    if (user == null) throw const AuthException('Sessão indisponível.');
    if (op.userId != user) throw StateError('Operação pertence a outro usuário.');
    final org = op.organizationId;
    switch (op.kind) {
      case OpKind.displacement:
        await _advance(op, 'displacement');
      case OpKind.arrive:
        await _advance(op, 'arrived');
      case OpKind.confirm:
        final photos = op.photoPaths;
        for (final (index, path) in photos.indexed) {
          final file = File(path);
          if (!await file.exists()) continue; // já enviada em uma tentativa anterior
          await _uploadPhoto(evidencePath(org, op.jobId!, user, op.id, index), await file.readAsBytes());
        }
        await _advance(op, str(op.payload['target']));
      case OpKind.expense:
        await _rpc('driver_add_expense_v1', {
          'p_org': org,
          'p_shift': op.shiftId,
          'p_op': op.id,
          'p_category': op.payload['category'],
          'p_amount': op.payload['amount'],
          'p_description': op.payload['description'],
          'p_liters': op.payload['liters'],
        });
      case OpKind.syncEvidence:
        await db.functions
            .invoke('driver-evidence-sync', body: {'organization_id': org, 'job_id': op.jobId})
            .timeout(const Duration(seconds: 60));
    }
  }

  Future<void> _advance(PendingOp op, String target) async {
    final p = op.payload;
    await _rpc('driver_advance_job_v1', {
      'p_org': op.organizationId,
      'p_job': op.jobId,
      'p_target': target,
      'p_op': op.id,
      'p_lat': toDouble(p['lat']),
      'p_lon': toDouble(p['lon']),
      'p_accuracy': toDouble(p['accuracy']),
      'p_at': p['at'],
      'p_recipient': p['recipient'],
      'p_notes': p['notes'],
    });
  }

  Future<void> _uploadPhoto(String path, Uint8List bytes) async {
    try {
      await db.storage
          .from('logistics-evidence')
          .uploadBinary(path, bytes, fileOptions: const FileOptions(contentType: 'image/jpeg', upsert: false))
          .timeout(const Duration(seconds: 90));
    } on StorageException catch (e) {
      final text = e.message.toLowerCase();
      if (e.statusCode == '409' || text.contains('already exists') || text.contains('duplicate')) return;
      rethrow;
    }
  }
}
