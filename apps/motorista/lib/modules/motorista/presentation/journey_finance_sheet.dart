import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/earnings.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/presentation/earnings_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/expenses.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';

/// Resumo financeiro operacional da jornada: ganhos do próprio motorista (calculados pelo
/// servidor) e despesas. A distância só é calculada no encerramento. Não é o faturamento da
/// empresa nem o valor das OS.
Future<void> showJourneyFinance(BuildContext context, MotoristaController controller, Journey journey) =>
    showUwSheet<void>(context, builder: (_) => JourneyFinanceSheet(controller: controller, journey: journey));

class JourneyFinanceSheet extends StatefulWidget {
  const JourneyFinanceSheet({super.key, required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  State<JourneyFinanceSheet> createState() => _JourneyFinanceSheetState();
}

class _JourneyFinanceSheetState extends State<JourneyFinanceSheet> {
  List<Json> _saved = const [];
  int _waiting = 0;
  Saved<JourneyEarnings>? _earnings;
  String _stamp = '';

  MotoristaController get _c => widget.controller;
  List<PendingOp> get _pending =>
      _c.engine.pending.where((o) => o.kind == OpKind.expense && o.shiftId == widget.journey.id).toList();

  @override
  void initState() {
    super.initState();
    _waiting = _pending.length;
    _c.engine.addListener(_onQueue);
    _stamp = _c.earningsStamp;
    _c.addListener(_onJourney);
    _load();
    _loadEarnings();
  }

  @override
  void dispose() {
    _c.engine.removeListener(_onQueue);
    _c.removeListener(_onJourney);
    super.dispose();
  }

  void _onQueue() {
    final now = _pending.length;
    final sent = now < _waiting;
    _waiting = now;
    if (sent) _load();
    if (mounted) setState(() {});
  }

  void _onJourney() {
    final stamp = _c.earningsStamp;
    if (stamp == _stamp) return;
    _stamp = stamp;
    _loadEarnings();
  }

  Future<void> _loadEarnings() async {
    final value = await _c.journeyEarnings(widget.journey.id);
    if (mounted) setState(() => _earnings = value);
  }

  Future<void> _load() async {
    final data = await _c.shiftExpenses(widget.journey.id);
    if (mounted) setState(() => _saved = data);
  }

  @override
  Widget build(BuildContext context) {
    final expenses = [for (final o in _pending) asJson(o.payload), ..._saved];
    final totals = ExpenseTotals.of(expenses);
    final vehicle = widget.journey.vehicle;
    final odometer = widget.journey.initialOdometerKm;
    UwValueRow row(String label, String value, IconData icon) =>
        UwValueRow(label, value, icon: icon, muted: value == notConfigured || value == 'Ao encerrar');
    return UwSheetBody(
      title: 'Financeiro da jornada',
      footer: ActionButton(
        label: 'Despesas da jornada',
        icon: Icons.add_card_outlined,
        onPressed: () async {
          await showExpenses(context, _c, widget.journey);
          await _load();
        },
      ),
      children: [
        JourneyEarningsRows(_earnings, icon: Icons.payments_outlined),
        const Divider(height: UwSpace.xl),
        row('Despesas registradas', formatMoney(totals.total), Icons.receipt_long_outlined),
        for (final entry in expenseCategories.entries)
          if (ExpenseTotals.of(expenses.where((e) => str(e['category']) == entry.key)).total > 0)
            UwValueRow(
              '   ${entry.value}',
              formatMoney(ExpenseTotals.of(expenses.where((e) => str(e['category']) == entry.key)).total),
            ),
        if (totals.liters > 0) row('Litros abastecidos', '${totals.liters.toStringAsFixed(1).replaceAll('.', ',')} L', Icons.opacity_rounded),
        const Divider(height: UwSpace.xl),
        row('Combustível do veículo', vehicle.fuelLabel, Icons.local_gas_station_outlined),
        row('Consumo médio', vehicle.consumptionLabel, Icons.speed_rounded),
        if (odometer != null) row('Hodômetro inicial', kmLabel(odometer) ?? notConfigured, Icons.pin_outlined),
        row('Distância e combustível estimado', 'Ao encerrar', Icons.route_outlined),
      ],
    );
  }
}
