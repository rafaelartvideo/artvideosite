import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Forma de pagamento cadastrada pela empresa no Financeiro.
class PaymentMethod {
  const PaymentMethod({required this.id, required this.name, required this.type});

  factory PaymentMethod.fromJson(Json json) => PaymentMethod(id: str(json['id']), name: str(json['name']), type: str(json['type']));

  final String id;
  final String name;
  final String type;

  /// Só o cartão de crédito é parcelado.
  bool get allowsInstallments => type == 'credit_card';
}

enum PaymentCondition { normal, cash }

/// O que o motorista informa sobre o valor recebido. Os valores autorizados vêm da parada.
class DeliveryPayment {
  const DeliveryPayment({required this.method, required this.amount, this.condition = PaymentCondition.normal, this.installments = 1});

  final PaymentMethod method;
  final double amount;
  final PaymentCondition condition;
  final int installments;

  /// Leva junto as condições vistas no aparelho: se o CRM mudou depois, o servidor marca para conferência.
  Json toPayload(Stop stop) => {
    'method_id': method.id,
    'amount': amount,
    'condition': condition.name,
    'installments': installments,
    'seen_amount': stop.paymentAmount,
    'seen_cash': stop.paymentCashAmount,
    'seen_max': stop.paymentMaxInstallments,
  };
}

int _cents(double value) => (value * 100).round();

/// Crédito é uma única cobrança do valor autorizado; as parcelas são da operadora.
double deliveryReceivedAmount(Stop stop, PaymentMethod? method, PaymentCondition condition, double entered) {
  if (condition == PaymentCondition.cash) return stop.paymentCashAmount ?? 0;
  if (method?.allowsInstallments ?? false) return stop.paymentAmount ?? 0;
  return entered;
}

/// Maior quantidade de parcelas que o motorista pode escolher para a forma e a condição.
int installmentLimit(Stop stop, PaymentMethod? method, PaymentCondition condition) =>
    condition == PaymentCondition.normal && (method?.allowsInstallments ?? false) ? stop.paymentMaxInstallments : 1;

/// Valores das parcelas em centavos: a sobra da divisão vai para as primeiras.
List<double> installmentValues(double amount, int count) {
  final total = _cents(amount);
  final base = total ~/ count;
  final rest = total - base * count;
  return [for (var i = 0; i < count; i++) (base + (i < rest ? 1 : 0)) / 100];
}

/// Mensagem de erro, ou `null` quando o recebimento pode ser registrado. O servidor confere de novo.
String? paymentError(Stop stop, DeliveryPayment? payment) {
  final total = stop.paymentAmount;
  if (total == null) return null;
  if (payment == null) return 'Informe a forma de pagamento e o valor recebido.';
  if (payment.amount <= 0) return 'Informe o valor recebido.';
  if (payment.condition == PaymentCondition.cash) {
    final cash = stop.paymentCashAmount;
    if (cash == null || _cents(payment.amount) != _cents(cash)) return 'O valor à vista precisa ser recebido por inteiro.';
  } else if (_cents(payment.amount) > _cents(total)) {
    return 'O valor recebido não pode passar do valor a receber.';
  }
  if (payment.condition == PaymentCondition.normal && payment.method.allowsInstallments &&
      _cents(payment.amount) != _cents(total)) {
    return 'O valor no cartão de crédito precisa ser recebido por inteiro.';
  }
  if (payment.installments < 1 || payment.installments > installmentLimit(stop, payment.method, payment.condition)) {
    return 'Quantidade de parcelas não autorizada.';
  }
  return null;
}

/// Confirmação recusada de uma entrega com valor, feita sem informar o recebimento.
bool needsPaymentInfo(Stop stop, PendingOp op) =>
    op.kind == OpKind.confirm && !stop.isPickup && stop.paymentAmount != null && op.paymentInfo == null;
