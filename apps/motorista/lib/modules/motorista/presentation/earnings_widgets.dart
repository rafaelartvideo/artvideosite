import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/domain/earnings.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';

/// Verde para o que já está aprovado; amarelo para o que ainda depende de fechamento ou aprovação.
Color payTone(BuildContext context, String status) => status == 'approved' ? context.uw.success : context.uw.warning;

/// Composição da remuneração: uma linha por tipo.
class PayBreakdown extends StatelessWidget {
  const PayBreakdown(this.lines, {super.key});
  final List<PayLine> lines;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final group in groupPayLines(lines))
        // O valor ocupa só o que precisa: a descrição fica com o resto da linha.
        Padding(
          padding: const EdgeInsets.only(left: UwSpace.md, top: UwSpace.xs, bottom: UwSpace.xs),
          child: MergeSemantics(
            child: Row(
              children: [
                Expanded(child: Text(group.detail.isEmpty ? group.label : '${group.label} · ${group.detail}')),
                const SizedBox(width: UwSpace.sm),
                Text(formatMoney(group.amount), style: const TextStyle(fontWeight: FontWeight.w700)),
              ],
            ),
          ),
        ),
    ],
  );
}

/// "Ganhos do motorista" de uma jornada, aberta ou encerrada. `value` nulo é leitura em curso.
class JourneyEarningsRows extends StatelessWidget {
  const JourneyEarningsRows(this.value, {super.key, this.icon});
  final Saved<JourneyEarnings>? value;
  final IconData? icon;

  static const _label = 'Ganhos do motorista';

  @override
  Widget build(BuildContext context) {
    final saved = value;
    final data = saved?.data;
    if (data == null || !data.hasValue) {
      final text = saved == null
          ? 'Carregando…'
          : saved.failed
          ? 'Indisponível sem conexão'
          : data != null && data.configured
          ? 'Sem valor apurado'
          : notConfigured;
      return UwValueRow(_label, text, icon: icon, muted: true);
    }
    final note = [
      data.statusLabel,
      if (data.status == 'predicted') 'o valor final sai no encerramento',
      if (saved?.savedAt != null) 'salvo em ${formatDateTime(saved!.savedAt!.toIso8601String())}',
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        UwValueRow(_label, formatMoney(data.total), icon: icon, color: payTone(context, data.status)),
        Text(note, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
        PayBreakdown(data.lines),
      ],
    );
  }
}
