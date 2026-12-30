import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/formatters/money_input.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';

/// Card financeiro da confirmação de entrega. Os valores autorizados são só leitura: o motorista
/// informa a forma, as parcelas permitidas, o valor recebido e o comprovante.
class DeliveryPaymentCard extends StatelessWidget {
  const DeliveryPaymentCard({
    super.key,
    required this.stop,
    required this.methods,
    required this.method,
    required this.condition,
    required this.installments,
    required this.amount,
    required this.onMethod,
    required this.onCondition,
    required this.onInstallments,
    required this.onAmount,
    required this.proof,
    this.error = '',
    this.requestConfirmation = false,
    this.confirmationReason = '',
    this.confirmationDetail,
    this.onRequestConfirmation,
    this.onConfirmationReason,
    this.onConfirmationDetail,
  });

  final Stop stop;
  final List<PaymentMethod> methods;
  final PaymentMethod? method;
  final PaymentCondition condition;
  final int installments;
  final TextEditingController amount;
  final ValueChanged<String> onMethod;
  final ValueChanged<PaymentCondition> onCondition;
  final ValueChanged<int> onInstallments;
  final ValueChanged<String> onAmount;

  /// Comprovante de pagamento (obrigatório).
  final Widget proof;
  final String error;
  final bool requestConfirmation;
  final String confirmationReason;
  final TextEditingController? confirmationDetail;
  final ValueChanged<bool>? onRequestConfirmation;
  final ValueChanged<String>? onConfirmationReason;
  final ValueChanged<String>? onConfirmationDetail;

  String _installmentText(double total, int count) {
    final values = installmentValues(total, count);
    if (values.first == values.last) return '${count}x de ${formatMoney(values.first)}';
    final first = values.where((v) => v == values.first).length;
    return '${count}x: ${first}x ${formatMoney(values.first)} + ${count - first}x ${formatMoney(values.last)}';
  }

  @override
  Widget build(BuildContext context) {
    final total = stop.paymentAmount;
    final cash = stop.paymentCashAmount;
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final credit = method?.allowsInstallments ?? false;
    final received = requestConfirmation ? (parseBrl(amount.text) ?? 0) : deliveryReceivedAmount(stop, method, condition, parseBrl(amount.text) ?? 0);
    final limit = installmentLimit(stop, method, condition);
    final chosen = installments.clamp(1, limit);
    final open = total == null || condition == PaymentCondition.cash ? 0.0 : total - received;
    final maxInstallments = stop.paymentMaxInstallments;
    const gap = SizedBox(height: UwSpace.sm);
    return Container(
      padding: const EdgeInsets.all(UwSpace.md),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(uwRadius),
        color: context.scheme.surfaceContainerLow,
        border: Border.all(color: context.scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.account_balance_wallet_outlined, color: context.uw.success),
              const SizedBox(width: UwSpace.sm),
              Expanded(child: Text('Pagamento na entrega', style: context.text.titleSmall)),
            ],
          ),
          if (stop.paymentSettled) ...[
            gap,
            Text('OS já quitada. Não cobre o cliente e anexe o comprovante apresentado.', style: context.text.titleSmall),
          ],
          if (total != null) ...[
            gap,
            Text('Valor a receber', style: muted),
            Text(formatMoney(total), style: context.text.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
            if (cash != null || maxInstallments > 1) ...[
              const Divider(height: UwSpace.lg),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (cash != null)
                    Expanded(
                      child: _Figure(
                        label: 'À vista',
                        value: formatMoney(cash),
                        color: context.uw.success,
                      ),
                    ),
                  if (cash != null && maxInstallments > 1) const SizedBox(width: UwSpace.md),
                  if (maxInstallments > 1)
                    Expanded(
                      child: _Figure(
                        label: 'Parcelamento permitido',
                        value: _installmentText(total, maxInstallments),
                        detail: 'No cartão de crédito',
                      ),
                    ),
                ],
              ),
            ],
            gap,
            if (methods.isEmpty)
              Text('Formas de pagamento indisponíveis. Atualize a jornada com internet.', style: muted)
            else ...[
              if (cash != null) ...[
                SegmentedButton<PaymentCondition>(
                  showSelectedIcon: false,
                  segments: const [
                    ButtonSegment(value: PaymentCondition.normal, label: Text('Normal')),
                    ButtonSegment(value: PaymentCondition.cash, label: Text('À vista')),
                  ],
                  selected: {condition},
                  onSelectionChanged: (value) => onCondition(value.first),
                ),
                gap,
              ],
              UwDropdown<String>(
                key: ValueKey('method-${method?.id ?? ''}'),
                label: 'Forma de pagamento *',
                value: method?.id ?? '',
                options: {'': 'Selecione', for (final m in methods) m.id: m.name},
                onChanged: onMethod,
              ),
              if (limit > 1) ...[
                gap,
                UwDropdown<int>(
                  key: ValueKey('installments-$chosen-$received'),
                  label: 'Parcelas',
                  value: chosen,
                  options: {for (var i = 1; i <= limit; i++) i: _installmentText(total, i)},
                  onChanged: onInstallments,
                ),
              ],
              if (method != null && (!credit || requestConfirmation)) ...[
                gap,
                UwTextField(
                  label: requestConfirmation ? 'Valor informado' : 'Valor recebido',
                  controller: amount,
                  prefixText: 'R\$ ',
                  hint: '0,00',
                  enabled: requestConfirmation || condition == PaymentCondition.normal,
                  keyboardType: TextInputType.number,
                  inputFormatters: const [BrlInputFormatter()],
                  onChanged: onAmount,
                ),
                if (!requestConfirmation && open >= 0.01 && received > 0) ...[
                  const SizedBox(height: UwSpace.xs),
                  Text('Ficam ${formatMoney(open)} em aberto na OS.', style: muted),
                ],
              ],
            ],
          ],
          gap,
          if (total != null && onRequestConfirmation != null) ...[
            UwDropdown<String>(
              label: 'Confirmação do pagamento',
              value: requestConfirmation ? 'office' : 'proof',
              options: const {'proof': 'Registrar recebimento', 'office': 'Solicitar confirmação da assistência'},
              onChanged: (value) => onRequestConfirmation!(value == 'office'),
            ),
            if (requestConfirmation) ...[
              gap,
              UwDropdown<String>(
                label: 'Justificativa *',
                value: confirmationReason,
                options: const {'': 'Selecione', ...confirmationReasons},
                onChanged: onConfirmationReason!,
              ),
              if (confirmationReason == 'other' && confirmationDetail != null) ...[
                gap,
                UwTextField(label: 'Descreva o motivo *', controller: confirmationDetail!, maxLength: 500, onChanged: onConfirmationDetail),
              ],
              gap,
              Text('Pendente de confirmação financeira pela assistência.', style: muted),
            ],
            gap,
          ],
          Text.rich(
            TextSpan(
              text: 'Comprovante de pagamento',
              children: [if (!requestConfirmation) TextSpan(text: ' *', style: TextStyle(color: context.uw.danger))],
            ),
            style: context.text.titleSmall,
            semanticsLabel: requestConfirmation ? 'Comprovante de pagamento, opcional' : 'Comprovante de pagamento, obrigatório',
          ),
          const SizedBox(height: UwSpace.xs),
          proof,
          if (error.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: UwSpace.xs),
              child: Semantics(liveRegion: true, child: Text(error, style: context.text.bodySmall?.copyWith(color: context.uw.danger))),
            ),
        ],
      ),
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure({required this.label, required this.value, this.detail, this.color});

  final String label;
  final String value;
  final String? detail;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: muted),
        Text(value, style: context.text.titleMedium?.copyWith(color: color, fontWeight: FontWeight.w700)),
        if (detail != null) Text(detail!, style: muted),
      ],
    );
  }
}
