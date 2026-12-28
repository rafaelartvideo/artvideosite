import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/presentation/expenses.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';

/// Resumo financeiro operacional da jornada em andamento. Só mostra o que existe: a remuneração
/// do motorista não é cadastrada no CRM e a distância só é calculada no encerramento. Não é o
/// faturamento da empresa nem o valor das OS.
class JourneyFinanceCard extends StatefulWidget {
  const JourneyFinanceCard({super.key, required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  State<JourneyFinanceCard> createState() => _JourneyFinanceCardState();
}

class _JourneyFinanceCardState extends State<JourneyFinanceCard> {
  List<Json> _saved = const [];
  int _waiting = 0;

  MotoristaController get _c => widget.controller;
  List<PendingOp> get _pending =>
      _c.engine.pending.where((o) => o.kind == OpKind.expense && o.shiftId == widget.journey.id).toList();

  @override
  void initState() {
    super.initState();
    _waiting = _pending.length;
    _c.engine.addListener(_onQueue);
    _load();
  }

  @override
  void didUpdateWidget(JourneyFinanceCard old) {
    super.didUpdateWidget(old);
    if (old.journey.id != widget.journey.id) _load();
  }

  @override
  void dispose() {
    _c.engine.removeListener(_onQueue);
    super.dispose();
  }

  void _onQueue() {
    final now = _pending.length;
    final sent = now < _waiting;
    _waiting = now;
    if (sent) _load();
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    final data = await _c.shiftExpenses(widget.journey.id);
    if (mounted) setState(() => _saved = data);
  }

  @override
  Widget build(BuildContext context) {
    final totals = ExpenseTotals.of([for (final o in _pending) asJson(o.payload), ..._saved]);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Financeiro da jornada', style: context.text.titleSmall),
            const SizedBox(height: UwSpace.xs),
            UwValueRow('Despesas registradas', formatMoney(totals.total), icon: Icons.receipt_long_outlined),
            const UwValueRow('Ganhos do motorista', notConfigured, icon: Icons.payments_outlined, muted: true),
            UwValueRow(
              'Consumo médio',
              widget.journey.vehicle.consumptionLabel,
              icon: Icons.local_gas_station_outlined,
              muted: widget.journey.vehicle.consumptionLabel == notConfigured,
            ),
            const UwValueRow('Distância e combustível estimado', 'Ao encerrar', icon: Icons.route_outlined, muted: true),
            const SizedBox(height: UwSpace.sm),
            ActionButton(
              style: ActionStyle.outlined,
              label: 'Despesas da jornada',
              icon: Icons.add_card_outlined,
              onPressed: () async {
                await showExpenses(context, _c, widget.journey);
                await _load();
              },
            ),
          ],
        ),
      ),
    );
  }
}
