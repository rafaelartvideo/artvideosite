import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/earnings.dart';
import 'package:motorista_union/modules/motorista/presentation/earnings_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_finance_sheet.dart';
import 'package:motorista_union/modules/motorista/presentation/profile_pages.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// "Meus ganhos": o que o próprio motorista tem a receber e já recebeu. Atualiza quando a
/// jornada ou a fila de envio mudam; sem conexão, mostra a última leitura guardada.
class EarningsPage extends StatefulWidget {
  const EarningsPage({super.key, required this.controller});
  final MotoristaController controller;

  @override
  State<EarningsPage> createState() => _EarningsPageState();
}

class _EarningsPageState extends State<EarningsPage> {
  Saved<Earnings>? _value;
  String _stamp = '';

  MotoristaController get _c => widget.controller;

  @override
  void initState() {
    super.initState();
    _stamp = _c.earningsStamp;
    _c.addListener(_onChange);
    _load();
  }

  @override
  void dispose() {
    _c.removeListener(_onChange);
    super.dispose();
  }

  void _onChange() {
    final stamp = _c.earningsStamp;
    if (stamp != _stamp) {
      _stamp = stamp;
      _load();
    }
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    final value = await _c.earnings();
    if (mounted) setState(() => _value = value);
  }

  @override
  Widget build(BuildContext context) {
    final journey = _c.journey;
    return Scaffold(
      appBar: AppBar(title: const Text('Meus ganhos')),
      body: SafeArea(
        top: false,
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(UwSpace.lg),
            children: [
              ..._content(context),
              const SizedBox(height: UwSpace.lg),
              if (journey != null && journey.started) ...[
                ActionButton(
                  label: 'Financeiro da jornada atual',
                  icon: Icons.account_balance_wallet_outlined,
                  onPressed: () => showJourneyFinance(context, _c, journey),
                ),
                const SizedBox(height: UwSpace.sm),
              ],
              ActionButton(
                style: ActionStyle.outlined,
                label: 'Jornadas encerradas',
                icon: Icons.history_rounded,
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(builder: (_) => JourneysPage(controller: _c)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _content(BuildContext context) {
    final value = _value;
    if (value == null) return const [UwSkeleton()];
    final data = value.data;
    if (data == null || data.isEmpty) {
      return [
        value.failed
            ? const UwEmptyState(
                icon: Icons.cloud_off_rounded,
                title: 'Não foi possível carregar os ganhos.',
                message: 'Verifique a conexão e puxe a tela para atualizar.',
              )
            : const UwEmptyState(
                icon: Icons.payments_outlined,
                title: 'Remuneração não configurada.',
                message: 'Quando a empresa cadastrar a sua remuneração, os valores aparecem aqui.',
              ),
      ];
    }
    final success = context.uw.success;
    final current = data.current;
    return [
      if (value.savedAt != null) ...[
        InfoBanner(
          icon: Icons.cloud_off_rounded,
          text: 'Sem conexão. Valores de ${formatDateTime(value.savedAt!.toIso8601String())}.',
        ),
        const SizedBox(height: UwSpace.md),
      ],
      UwEqualRow(
        children: [
          UwStatTile(value: formatMoney(data.today), label: 'Hoje', color: success),
          UwStatTile(value: formatMoney(data.week), label: 'Semana', color: success),
        ],
      ),
      const SizedBox(height: UwSpace.sm),
      UwEqualRow(
        children: [
          UwStatTile(value: formatMoney(data.month), label: 'Mês', color: success),
          UwStatTile(value: formatMoney(data.total), label: 'Total', color: success),
        ],
      ),
      const SizedBox(height: UwSpace.sm),
      _card([
        UwValueRow(
          'Aguardando aprovação',
          formatMoney(data.awaiting),
          icon: Icons.hourglass_top_rounded,
          color: context.uw.warning,
        ),
        UwValueRow('A receber', formatMoney(data.toReceive), icon: Icons.schedule_rounded),
        UwValueRow('Recebido', formatMoney(data.received), icon: Icons.check_circle_outline_rounded, color: success),
      ]),
      if (current != null && current.hasValue) ...[
        const UwSectionTitle('Jornada atual'),
        _card([JourneyEarningsRows(Saved(data: current), icon: Icons.local_shipping_outlined)]),
      ],
      if (data.journeys.isNotEmpty) ...[
        const UwSectionTitle('Jornadas'),
        for (final item in data.journeys) _journey(context, item),
      ],
      if (data.payments.isNotEmpty) ...[
        const UwSectionTitle('Pagamentos'),
        _card([for (final payment in data.payments) _payment(context, payment)]),
      ],
    ];
  }

  Widget _card(List<Widget> children) => Card(
    child: Padding(
      padding: const EdgeInsets.all(UwSpace.md),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
    ),
  );

  Widget _journey(BuildContext context, JourneyEarnings item) {
    final details = [
      item.statusLabel,
      if (item.km != null && item.km! > 0) '${item.km!.toStringAsFixed(1).replaceAll('.', ',')} km',
      if (item.minutes != null && item.minutes! > 0) formatDuration(Duration(minutes: item.minutes!)),
    ].where((part) => part.isNotEmpty).join(' · ');
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ExpansionTile(
        shape: const Border(),
        collapsedShape: const Border(),
        title: Row(
          children: [
            Expanded(child: Text(formatDate(item.endedAt?.toIso8601String()))),
            Text(
              formatMoney(item.total),
              style: TextStyle(fontWeight: FontWeight.w800, color: payTone(context, item.status)),
            ),
          ],
        ),
        subtitle: Text(details),
        childrenPadding: const EdgeInsets.fromLTRB(UwSpace.md, 0, UwSpace.md, UwSpace.md),
        children: [PayBreakdown(item.lines)],
      ),
    );
  }

  Widget _payment(BuildContext context, PayRecord payment) {
    final label = [
      formatDate(payment.occurredAt?.toIso8601String()),
      payment.method,
      if (payment.reversed) 'Estornado',
    ].where((part) => part.isNotEmpty).join(' · ');
    return UwValueRow(
      label,
      formatMoney(payment.amount),
      muted: payment.reversed,
      color: payment.reversed ? null : context.uw.success,
    );
  }
}
