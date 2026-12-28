import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/formatters/money_input.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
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
    final received = parseBrl(amount.text) ?? 0;
    final limit = installmentLimit(stop, method, condition);
    final chosen = installments.clamp(1, limit);
    final open = total == null || condition == PaymentCondition.cash ? 0.0 : total - received;
    const gap = SizedBox(height: UwSpace.sm);
    return Container(
      padding: const EdgeInsets.all(UwSpace.md),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(uwRadius),
        border: Border.all(color: context.uw.warning.withValues(alpha: 0.55)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.payments_outlined, color: context.uw.warning),
              const SizedBox(width: UwSpace.sm),
              Expanded(child: Text('Pagamento na entrega', style: context.text.titleSmall)),
            ],
          ),
          if (total != null) ...[
            gap,
            UwValueRow('Valor normal a receber', formatMoney(total)),
            if (cash != null) UwValueRow('Valor à vista', formatMoney(cash)),
            if (stop.paymentMaxInstallments > 1)
              UwValueRow(
                'Parcelamento autorizado',
                'até ${stop.paymentMaxInstallments}x de ${formatMoney(installmentValues(total, stop.paymentMaxInstallments).last)} no crédito',
              ),
            const Divider(height: UwSpace.lg),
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
                label: 'Forma de pagamento',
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
                  options: {for (var i = 1; i <= limit; i++) i: _installmentText(received > 0 ? received : total, i)},
                  onChanged: onInstallments,
                ),
              ],
              gap,
              UwTextField(
                label: 'Valor recebido',
                controller: amount,
                prefixText: 'R\$ ',
                hint: '0,00',
                enabled: condition == PaymentCondition.normal,
                keyboardType: TextInputType.number,
                inputFormatters: const [BrlInputFormatter()],
                onChanged: onAmount,
              ),
              if (open >= 0.01 && received > 0) ...[
                const SizedBox(height: UwSpace.xs),
                Text('Ficam ${formatMoney(open)} em aberto na OS.', style: muted),
              ],
            ],
          ],
          gap,
          Text.rich(
            TextSpan(
              text: 'Comprovante de pagamento',
              children: [TextSpan(text: ' *', style: TextStyle(color: context.uw.danger))],
            ),
            style: context.text.titleSmall,
            semanticsLabel: 'Comprovante de pagamento, obrigatório',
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
