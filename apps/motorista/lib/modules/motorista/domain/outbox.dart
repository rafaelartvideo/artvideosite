import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';

/// Tipos de operação que o motorista pode registrar sem conexão.
enum OpKind {
  /// Avisar o CRM que saiu para a parada (entrega: registra o carregamento).
  displacement,

  /// Primeira etapa: chegada ao endereço.
  arrive,

  /// Segunda etapa: coleta/entrega confirmada, com recebedor e fotos.
  confirm,

  /// Despesa da jornada.
  expense,

  /// Aproveitar na OS as fotos já enviadas (best effort, não bloqueia nada).
  syncEvidence,
}

enum OpState { pending, failed }

/// Operação aguardando envio. O `id` é a chave de idempotência enviada ao servidor.
class PendingOp {
  PendingOp({
    required this.id,
    required this.kind,
    required this.userId,
    required this.organizationId,
    required this.createdAt,
    this.jobId,
    this.shiftId,
    Json? payload,
    this.attempts = 0,
    this.state = OpState.pending,
    this.error,
  }) : payload = payload ?? {};

  factory PendingOp.fromJson(Json json) => PendingOp(
    id: str(json['id']),
    kind: OpKind.values.firstWhere((k) => k.name == json['kind'], orElse: () => OpKind.syncEvidence),
    userId: str(json['user_id']),
    organizationId: str(json['organization_id']),
    createdAt: parseDate(json['created_at']) ?? DateTime.now(),
    jobId: json['job_id'] == null ? null : str(json['job_id']),
    shiftId: json['shift_id'] == null ? null : str(json['shift_id']),
    payload: asJson(json['payload']),
    attempts: (json['attempts'] as num?)?.toInt() ?? 0,
    state: json['state'] == 'failed' ? OpState.failed : OpState.pending,
    error: json['error'] == null ? null : str(json['error']),
  );

  final String id;
  final OpKind kind;
  final String userId;
  final String organizationId;
  final DateTime createdAt;
  final String? jobId;
  final String? shiftId;
  final Json payload;
  int attempts;
  OpState state;
  String? error;

  bool get failed => state == OpState.failed;

  Json toJson() => {
    'id': id,
    'kind': kind.name,
    'user_id': userId,
    'organization_id': organizationId,
    'created_at': createdAt.toUtc().toIso8601String(),
    'job_id': jobId,
    'shift_id': shiftId,
    'payload': payload,
    'attempts': attempts,
    'state': state.name,
    'error': error,
  };

  /// Fotos locais (confirm) ainda não removidas.
  List<String> get photoPaths => [...evidencePaths, ...paymentPaths, ?receiptPath];

  /// Foto do comprovante de uma despesa.
  String? get receiptPath => payload['receipt'] == null ? null : '${payload['receipt']}';

  /// Fotos e vídeos de evidência da coleta/entrega.
  List<String> get evidencePaths => (payload['photos'] as List? ?? const []).map((e) => '$e').toList();

  /// Foto do comprovante de pagamento (entrega com pagamento no ato).
  String? get paymentPath => payload['payment'] == null ? null : '${payload['payment']}';
  List<String> get paymentPaths => payload['payments'] is List ? (payload['payments'] as List).map((e) => '$e').toList() : [?paymentPath];

  /// Recebimento informado pelo motorista (forma, valor, condição e parcelas).
  Json? get paymentInfo => payload['payment_info'] is Map ? asJson(payload['payment_info']) : null;
}

/// Próxima operação executável, respeitando a ordem de criação.
/// Operações de uma parada com falha ficam bloqueadas: as seguintes dependem dela.
PendingOp? nextRunnable(List<PendingOp> ops) {
  final blockedJobs = <String>{};
  for (final op in ops) {
    if (op.failed && op.jobId != null && op.kind != OpKind.syncEvidence) blockedJobs.add(op.jobId!);
  }
  for (final op in ops) {
    if (op.failed) continue;
    if (op.jobId != null && blockedJobs.contains(op.jobId) && op.kind != OpKind.syncEvidence) continue;
    return op;
  }
  return null;
}

/// Sobrepõe as confirmações ainda não enviadas ao estado do servidor, para a tela refletir
/// o que o motorista já fez. Operações com falha não são aplicadas.
Journey applyPending(Journey journey, List<PendingOp> ops) {
  final byJob = <String, List<PendingOp>>{};
  for (final op in ops) {
    if (op.failed || op.jobId == null || op.kind == OpKind.syncEvidence || op.kind == OpKind.expense) continue;
    byJob.putIfAbsent(op.jobId!, () => []).add(op);
  }
  if (byJob.isEmpty) return journey;
  final stops = [
    for (final stop in journey.stops)
      byJob.containsKey(stop.id) ? _overlay(stop, byJob[stop.id]!) : stop,
  ];
  return journey.copyWith(stops: stops);
}

const _rank = {'assigned': 0, 'loaded': 1, 'arrived': 2, 'collected': 3, 'delivered': 3, 'received': 4};

Stop _overlay(Stop stop, List<PendingOp> ops) {
  var current = stop;
  for (final op in ops) {
    final at = parseDate(op.payload['at']);
    switch (op.kind) {
      case OpKind.displacement:
        if (current.displacementAt == null) {
          current = current.copyWith(
            displacementAt: at ?? op.createdAt,
            status: !current.isPickup && current.status == 'assigned' ? 'loaded' : null,
            pendingSync: true,
          );
        }
      case OpKind.arrive:
        if ((_rank[current.status] ?? 0) < 2) {
          current = current.copyWith(status: 'arrived', arrivedAt: at ?? op.createdAt, pendingSync: true);
        }
      case OpKind.confirm:
        final target = current.isPickup ? 'collected' : 'delivered';
        if ((_rank[current.status] ?? 0) < 3) {
          current = current.copyWith(
            status: target,
            recipient: str(op.payload['recipient']),
            hasPhoto: true,
            collectedAt: current.isPickup ? (at ?? op.createdAt) : null,
            finishedAt: current.isPickup ? null : (at ?? op.createdAt),
            pendingSync: true,
          );
        }
      case OpKind.expense:
      case OpKind.syncEvidence:
        break;
    }
  }
  return current;
}
