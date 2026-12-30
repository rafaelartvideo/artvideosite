import 'package:motorista_union/shared/utils/json.dart';

enum JobKind { pickup, delivery }

/// Equipamento vinculado à operação (OS).
class Equipment {
  const Equipment({this.type = '', this.brand = '', this.model = '', this.serial = ''});
  factory Equipment.fromJson(Json json) => Equipment(
    type: str(json['type']),
    brand: str(json['brand']),
    model: str(json['model']),
    serial: str(json['serial_number']),
  );
  final String type;
  final String brand;
  final String model;

  /// Número de série; vazio enquanto o servidor não o envia.
  final String serial;

  String get label {
    final parts = [type, brand, model].where((p) => p.isNotEmpty).toList();
    return parts.isEmpty ? 'Equipamento não informado' : parts.join(' · ');
  }

  Json toJson() => {'type': type, 'brand': brand, 'model': model, 'serial_number': serial};
}

/// Operação (coleta ou entrega) de uma jornada, como o motorista a enxerga.
class Stop {
  const Stop({
    required this.id,
    required this.kind,
    required this.status,
    required this.address,
    this.orderId,
    this.orderNumber,
    this.windowStart,
    this.windowEnd,
    this.notes = '',
    this.recipient = '',
    this.customerName = '',
    this.customerPhone = '',
    this.equipment = const Equipment(),
    this.labelPath,
    this.released = true,
    this.collectPayment = false,
    this.paymentAmount,
    this.paymentCashAmount,
    this.paymentSettled = false,
    this.paymentMaxInstallments = 1,
    this.displacementAt,
    this.hasPhoto = false,
    this.arrivedAt,
    this.collectedAt,
    this.finishedAt,
    this.pendingSync = false,
    this.isManual = false,
    this.isService = false,
    this.requiresEvidence = true,
    this.priority = 0,
    this.latitude,
    this.longitude,
  });

  factory Stop.fromJson(Json json) => Stop(
    id: str(json['id']),
    kind: json['kind'] == 'delivery' ? JobKind.delivery : JobKind.pickup,
    status: str(json['status'], 'requested'),
    address: str(json['address']),
    orderId: json['order_id'] == null ? null : str(json['order_id']),
    orderNumber: json['order_number'] == null ? null : str(json['order_number']),
    windowStart: parseDate(json['window_start']),
    windowEnd: parseDate(json['window_end']),
    notes: str(json['notes']),
    recipient: str(json['recipient']),
    customerName: str(json['customer_name']),
    customerPhone: str(json['customer_phone']),
    equipment: Equipment.fromJson(asJson(json['equipment'])),
    labelPath: json['label_path'] == null ? null : str(json['label_path']),
    released: json['released'] != false,
    collectPayment: json['collect_payment'] == true,
    paymentAmount: toDouble(json['payment_amount']),
    paymentCashAmount: toDouble(json['payment_cash_amount']),
    paymentMaxInstallments: (toDouble(json['payment_max_installments']) ?? 1).round().clamp(1, 12),
    paymentSettled: json['payment_settled'] == true,
    displacementAt: parseDate(json['displacement_at']),
    hasPhoto: json['has_photo'] == true,
    arrivedAt: parseDate(json['arrived_at']),
    collectedAt: parseDate(json['collected_at']),
    finishedAt: parseDate(json['finished_at']),
    isManual: json['is_manual'] == true,
    isService: json['is_service'] == true,
    requiresEvidence: json['requires_evidence'] != false,
    priority: (toDouble(json['priority']) ?? 0).round().clamp(0, 2),
  );

  final String id;
  final JobKind kind;
  final String status;
  final String address;
  final String? orderId;
  final String? orderNumber;
  final DateTime? windowStart;
  final DateTime? windowEnd;
  final String notes;
  final String recipient;
  final String customerName;
  final String customerPhone;
  final Equipment equipment;
  final String? labelPath;
  final bool released;

  /// Entrega com pagamento no ato: exige a foto do comprovante.
  final bool collectPayment;

  /// Condições autorizadas no CRM; o motorista só consulta.
  final double? paymentAmount;
  final double? paymentCashAmount;
  final int paymentMaxInstallments;

  /// A OS foi quitada depois da solicitação: não há o que cobrar.
  final bool paymentSettled;
  final DateTime? displacementAt;
  final bool hasPhoto;
  final DateTime? arrivedAt;
  final DateTime? collectedAt;
  final DateTime? finishedAt;

  /// Há confirmação local ainda não enviada ao servidor.
  final bool pendingSync;

  /// Operação criada pela empresa sem OS.
  final bool isManual;

  /// Outro serviço: segue o fluxo da entrega.
  final bool isService;

  /// A confirmação exige foto ou vídeo. O servidor aplica a mesma regra.
  final bool requiresEvidence;

  /// 0 normal, 1 alta, 2 urgente.
  final int priority;

  /// Coordenadas da parada definidas na rota do CRM, quando existem.
  final double? latitude;
  final double? longitude;

  bool get isPickup => kind == JobKind.pickup;
  bool get isCancelled => status == 'cancelled';
  String get operationLabel => isService
      ? 'Serviço'
      : isPickup
      ? 'Coleta'
      : 'Entrega';
  String get orderLabel => orderNumber != null
      ? 'OS #$orderNumber'
      : isManual
      ? 'Sem OS'
      : 'Pré-OS';
  String get priorityLabel => switch (priority) {
    2 => 'Urgente',
    1 => 'Prioridade alta',
    _ => '',
  };

  /// O motorista já cumpriu a sua parte (coletou ou entregou).
  bool get driverDone => const ['collected', 'received', 'delivered'].contains(status);

  /// Etapa encerrada de ponta a ponta (a coleta só encerra no recebimento pela assistência).
  bool get closed => const ['received', 'delivered', 'cancelled'].contains(status);

  Stop copyWith({
    String? status,
    String? recipient,
    DateTime? arrivedAt,
    DateTime? collectedAt,
    DateTime? finishedAt,
    DateTime? displacementAt,
    bool? hasPhoto,
    bool? pendingSync,
    double? latitude,
    double? longitude,
  }) => Stop(
    id: id,
    kind: kind,
    status: status ?? this.status,
    address: address,
    orderId: orderId,
    orderNumber: orderNumber,
    windowStart: windowStart,
    windowEnd: windowEnd,
    notes: notes,
    recipient: recipient ?? this.recipient,
    customerName: customerName,
    customerPhone: customerPhone,
    equipment: equipment,
    labelPath: labelPath,
    released: released,
    collectPayment: collectPayment,
    paymentAmount: paymentAmount,
    paymentCashAmount: paymentCashAmount,
    paymentMaxInstallments: paymentMaxInstallments,
    paymentSettled: paymentSettled,
    displacementAt: displacementAt ?? this.displacementAt,
    hasPhoto: hasPhoto ?? this.hasPhoto,
    arrivedAt: arrivedAt ?? this.arrivedAt,
    collectedAt: collectedAt ?? this.collectedAt,
    finishedAt: finishedAt ?? this.finishedAt,
    pendingSync: pendingSync ?? this.pendingSync,
    isManual: isManual,
    isService: isService,
    requiresEvidence: requiresEvidence,
    priority: priority,
    latitude: latitude ?? this.latitude,
    longitude: longitude ?? this.longitude,
  );

  /// Texto da situação para o motorista. Com a jornada iniciada, uma operação ainda não
  /// confirmada está aguardando a coleta ou a entrega, não o início.
  String statusText({required bool journeyStarted}) {
    if (!released && !closed && !driverDone && !isCancelled && !isPickup) {
      return 'Aguardando liberação';
    }
    if (displacementAt != null && (status == 'assigned' || status == 'loaded')) {
      return 'Em deslocamento';
    }
    return switch (status) {
      'assigned' => !journeyStarted
          ? 'Aguardando início'
          : isPickup
          ? 'Aguardando coleta'
          : 'Aguardando entrega',
      'loaded' => 'Carregado',
      'arrived' => 'No cliente',
      'collected' => 'Coletado · falta receber na assistência',
      'received' => 'Recebido na assistência',
      'delivered' => 'Entregue',
      'cancelled' => 'Cancelado',
      _ => 'Solicitado',
    };
  }
}
