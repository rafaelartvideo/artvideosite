import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;
import 'package:uuid/uuid.dart';

import 'package:motorista_union/core/realtime/realtime_hub.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';

const _uuid = Uuid();

/// Nome determinístico da foto: o reenvio da mesma operação grava o mesmo arquivo (sem duplicar).
/// Vídeos também usam o prefixo `photo-` (regras do banco); o tipo é dado pela extensão.
String evidencePath(String org, String job, String user, String opId, int index, {String ext = 'jpg', String kind = 'photo'}) =>
    '$org/$job/$user/$kind-${_uuid.v5(Namespace.url.value, '$opId:$index')}.$ext';

/// Extensão de vídeo aceita no bucket de evidências, ou `null` se o arquivo é foto.
String? videoExtension(String path) {
  final dot = path.lastIndexOf('.');
  final ext = dot < 0 ? '' : path.substring(dot + 1).toLowerCase();
  return const {'mp4', 'mov', 'webm'}.contains(ext) ? ext : null;
}

/// Extensão da foto como foi gravada (`jpg` quando não é PNG nem WEBP).
String photoExtension(String path) {
  final ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
  return const {'png', 'webp'}.contains(ext) ? ext : 'jpg';
}

String _photoContentType(String ext) => switch (ext) {
  'png' => 'image/png',
  'webp' => 'image/webp',
  _ => 'image/jpeg',
};

/// Bucket privado dos comprovantes de despesa.
const receiptsBucket = 'logistics-expense-receipts';

String _videoContentType(String ext) => switch (ext) {
  'mov' => 'video/quicktime',
  'webm' => 'video/webm',
  _ => 'video/mp4',
};

/// Contrato usado pelo aplicativo (permite testar o controlador sem rede).
abstract class DriverBackend {
  String? get userId;
  Future<bool> isLinkedDriver(String org);
  Future<Json?> snapshot(String org);
  Future<String?> signedLabelUrl(String path);

  /// Fotos e vídeos de uma parada da jornada aberta do próprio motorista.
  Future<List<Json>> jobMedia(String org, String job);
  Future<String?> signedMediaUrl(String bucket, String path);
  Future<bool> verifyTracker(String org, String shift, String identifier);
  Future<String> enrollTracker(String org, String shift);
  /// Inicia a jornada com a posição atual; o servidor cria o rastreador do aplicativo.
  Future<void> startJourney(String org, String shift, LocationFix fix);
  Future<Json> trackingSettings(String org);
  Future<void> reportDeviceStatus(String org, String shift, Json status);
  Future<void> finishJourney(String org, String shift, String notes);
  Future<Json> history(String org, int page);

  /// Totais e dados do perfil do próprio motorista; `null` quando o servidor ainda não oferece.
  Future<Json?> profileSummary(String org);

  /// Ganhos do próprio motorista; `null` quando o servidor não oferece a consulta.
  Future<Json?> earnings(String org);
  Future<Json?> journeyEarnings(String org, String shift);
  Future<Json> historyDetail(String org, String shift);
  Future<List<Json>> expenses(String org, String shift);

  /// `false` quando o servidor ainda não guarda comprovantes de despesa.
  bool get receiptsSupported;
  Future<String?> signedReceiptUrl(String path);

  /// Ocorrências das operações informadas (da jornada aberta do próprio motorista).
  Future<List<Json>> incidents(String org, List<String> jobs);
  Future<void> reportIncident(String org, String job, String category, String description);

  /// Equipamentos, evidências e comprovantes de uma jornada encerrada do próprio motorista;
  /// `null` quando o servidor ainda não oferece a consulta.
  Future<Json?> historyExtras(String org, String shift);
  Future<void> run(PendingOp op);

  /// Avisa mudanças nas operações/jornada em tempo real; devolve a função que cancela.
  VoidCallback listenChanges(String org, String shift, VoidCallback onChange);
}

/// Acesso ao Supabase do Union World. Toda a segurança (empresa, jornada própria, regras de
/// OS) é aplicada pelo banco; o aplicativo só chama RPCs e políticas já existentes.
class DriverApi implements DriverBackend {
  DriverApi(this.db, this.realtime);
  final SupabaseClient db;
  final RealtimeHub realtime;

  static const _timeout = Duration(seconds: 25);

  @override
  String? get userId => db.auth.currentUser?.id;

  Future<dynamic> _rpc(String name, [Json? params]) async =>
      await db.rpc(name, params: params).timeout(_timeout);

  /// O motorista precisa estar vinculado à empresa (cadastro de motorista da logística).
  @override
  Future<bool> isLinkedDriver(String org) async => await _rpc('is_my_logistics_driver_v1', {'p_organization_id': org}) == true;

  // ── Jornada ───────────────────────────────────────────────────────────────────────────
  /// Jornada aberta do motorista, com paradas, rota e equipamentos; `null` quando não há.
  @override
  Future<Json?> snapshot(String org) async {
    final value = await _rpc('driver_app_snapshot_v2', {'p_org': org});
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
  Future<List<Json>> jobMedia(String org, String job) async {
    final value = await _rpc('driver_job_media_v1', {'p_org': org, 'p_job': job});
    return [for (final item in value is List ? value : const []) asJson(item)];
  }

  @override
  Future<String?> signedMediaUrl(String bucket, String path) async {
    try {
      return await db.storage.from(bucket).createSignedUrl(path, 600).timeout(_timeout);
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
  Future<void> startJourney(String org, String shift, LocationFix fix) async {
    await _rpc('driver_start_journey_v1', {
      'p_org': org,
      'p_shift': shift,
      'p_lat': fix.latitude,
      'p_lon': fix.longitude,
      'p_accuracy': fix.accuracy,
      'p_recorded': fix.at.toUtc().toIso8601String(),
    });
  }

  @override
  Future<Json> trackingSettings(String org) async =>
      asJson(await _rpc('logistics_tracking_settings_v1', {'p_org': org}));

  @override
  Future<void> reportDeviceStatus(String org, String shift, Json status) async {
    await _rpc('driver_report_device_status_v1', {'p_org': org, 'p_shift': shift, 'p_status': status});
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
  Future<Json?> profileSummary(String org) async {
    try {
      return asJson(await _rpc('driver_profile_summary_v1', {'p_org': org}));
    } on PostgrestException catch (e) {
      if (e.code != 'PGRST202') rethrow;
      return null;
    }
  }

  /// Servidor sem a função (PGRST202) ou conta sem acesso (42501): não há o que mostrar.
  Future<Json?> _optional(String name, Json params) async {
    try {
      return asJson(await _rpc(name, params));
    } on PostgrestException catch (e) {
      if (e.code != 'PGRST202' && e.code != '42501') rethrow;
      return null;
    }
  }

  @override
  Future<Json?> earnings(String org) => _optional('driver_earnings_v1', {'p_org': org});

  @override
  Future<Json?> journeyEarnings(String org, String shift) =>
      _optional('driver_journey_earnings_v1', {'p_org': org, 'p_shift': shift});

  @override
  Future<Json> historyDetail(String org, String shift) async =>
      asJson(await _rpc('logistics_closed_detail', {'p_org': org, 'p_shift': shift, 'p_driver_only': true}));

  @override
  bool receiptsSupported = true;

  Future<List<Json>> _expenses(String org, String shift, String columns) async => rows(
    await db
        .from('logistics_expenses')
        .select(columns)
        .eq('organization_id', org)
        .eq('shift_id', shift)
        .order('created_at', ascending: false)
        .limit(200)
        .timeout(_timeout),
  );

  @override
  Future<List<Json>> expenses(String org, String shift) async {
    const columns = 'id,category,amount,description,liters,created_at';
    try {
      final result = await _expenses(org, shift, '$columns,receipt_path');
      receiptsSupported = true;
      return result;
    } on PostgrestException catch (e) {
      // 42703: coluna inexistente (servidor ainda sem a atualização dos comprovantes).
      if (e.code != '42703') rethrow;
      receiptsSupported = false;
      return _expenses(org, shift, columns);
    }
  }

  @override
  Future<String?> signedReceiptUrl(String path) => signedMediaUrl(receiptsBucket, path);

  @override
  Future<List<Json>> incidents(String org, List<String> jobs) async => jobs.isEmpty
      ? const []
      : rows(
          await db
              .from('logistics_incidents')
              .select('job_id,category,description,created_at,resolved_at,resolution')
              .eq('organization_id', org)
              .inFilter('job_id', jobs)
              .order('created_at', ascending: false)
              .limit(200)
              .timeout(_timeout),
        );

  @override
  Future<void> reportIncident(String org, String job, String category, String description) async {
    await db
        .from('logistics_incidents')
        .insert({'organization_id': org, 'job_id': job, 'category': category, 'description': description})
        .timeout(_timeout);
  }

  @override
  Future<Json?> historyExtras(String org, String shift) async {
    try {
      return asJson(await _rpc('driver_history_extras_v1', {'p_org': org, 'p_shift': shift}));
    } on PostgrestException catch (e) {
      if (e.code != 'PGRST202') rethrow;
      return null;
    }
  }

  @override
  VoidCallback listenChanges(String org, String shift, VoidCallback onChange) => realtime.listenMany(
    channel: 'driver-journey:$shift',
    sources: [
      (table: 'logistics_jobs', column: 'shift_id', value: shift),
      (table: 'logistics_shifts', column: 'id', value: shift),
    ],
    onChange: onChange,
  );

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
        final photos = op.evidencePaths;
        for (final (index, payment) in op.paymentPaths.indexed) {
          if (!await File(payment).exists()) continue;
          final ext = photoExtension(payment);
          await _uploadPhoto(
            evidencePath(org, op.jobId!, user, op.id, photos.length + index, kind: 'payment', ext: ext),
            await File(payment).readAsBytes(),
            ext: ext,
          );
        }
        // O recebimento vai primeiro: se a entrega foi cancelada ou confirmada pelo escritório enquanto
        // o aparelho estava sem internet, o dinheiro recebido ainda chega ao CRM. Repetir não duplica.
        final info = op.paymentInfo;
        if (info != null) {
          final request = info['confirmation_reason'] != null;
          await _rpc(request ? 'driver_request_payment_confirmation_v1' : 'driver_record_delivery_payment_v1', {
            'p_org': org,
            'p_job': op.jobId,
            'p_op': op.id,
            'p_amount': info['amount'],
            'p_method': info['method_id'],
            'p_installments': info['installments'],
            'p_condition': info['condition'],
            'p_seen_amount': info['seen_amount'],
            'p_seen_cash': info['seen_cash'],
            'p_seen_max': info['seen_max'],
            'p_at': op.payload['at'],
            if (request) 'p_reason': info['confirmation_reason'],
            if (request) 'p_detail': info['confirmation_detail'],
          });
        }
        for (final (index, path) in photos.indexed) {
          final file = File(path);
          if (!await file.exists()) continue; // já enviada em uma tentativa anterior
          final video = videoExtension(path);
          if (video != null) {
            await _uploadVideo(evidencePath(org, op.jobId!, user, op.id, index, ext: video), file, video);
          } else {
            final ext = photoExtension(path);
            await _uploadPhoto(
              evidencePath(org, op.jobId!, user, op.id, index, ext: ext),
              await file.readAsBytes(),
              ext: ext,
            );
          }
        }
        await _advance(op, str(op.payload['target']));
      case OpKind.expense:
        final params = <String, dynamic>{
          'p_org': org,
          'p_shift': op.shiftId,
          'p_op': op.id,
          'p_category': op.payload['category'],
          'p_amount': op.payload['amount'],
          'p_description': op.payload['description'],
          'p_liters': op.payload['liters'],
        };
        final receipt = op.receiptPath;
        if (receipt == null) {
          await _rpc('driver_add_expense_v1', params);
        } else {
          final ext = photoExtension(receipt);
          // Mesmo nome em qualquer nova tentativa: o reenvio não duplica o arquivo.
          final target = '$org/${op.shiftId}/$user/expense-${_uuid.v5(Namespace.url.value, op.id)}.$ext';
          final file = File(receipt);
          StorageException? refused;
          if (await file.exists()) {
            try {
              await _uploadPhoto(target, await file.readAsBytes(), ext: ext, bucket: receiptsBucket);
            } on StorageException catch (e) {
              // Num reenvio com a jornada já encerrada o envio é negado; o servidor ainda
              // reconhece a despesa gravada.
              refused = e;
            }
          }
          try {
            await _rpc('driver_add_expense_v2', {...params, 'p_receipt': target});
          } on PostgrestException {
            if (refused != null) throw refused;
            rethrow;
          }
        }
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

  Future<void> _uploadVideo(String path, File file, String ext) async {
    try {
      await db.storage
          .from('logistics-evidence')
          .upload(path, file, fileOptions: FileOptions(contentType: _videoContentType(ext), upsert: false))
          .timeout(const Duration(minutes: 5));
    } on StorageException catch (e) {
      final text = e.message.toLowerCase();
      if (e.statusCode == '409' || text.contains('already exists') || text.contains('duplicate')) return;
      rethrow;
    }
  }

  Future<void> _uploadPhoto(String path, Uint8List bytes, {String ext = 'jpg', String bucket = 'logistics-evidence'}) async {
    try {
      await db.storage
          .from(bucket)
          .uploadBinary(path, bytes, fileOptions: FileOptions(contentType: _photoContentType(ext), upsert: false))
          .timeout(const Duration(seconds: 90));
    } on StorageException catch (e) {
      final text = e.message.toLowerCase();
      if (e.statusCode == '409' || text.contains('already exists') || text.contains('duplicate')) return;
      rethrow;
    }
  }
}
