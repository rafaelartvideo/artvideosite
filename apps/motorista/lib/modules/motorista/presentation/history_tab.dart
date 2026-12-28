import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/history_filter.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/presentation/history_detail.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Jornadas encerradas, com filtro por período e situação.
class HistoryTab extends StatefulWidget {
  const HistoryTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  State<HistoryTab> createState() => _HistoryTabState();
}

class _HistoryTabState extends State<HistoryTab> {
  HistoryPeriod _period = HistoryPeriod.all;
  HistoryStatus _status = HistoryStatus.all;
  // Evita repetir sem parar o pedido de mais páginas quando ele falha.
  int _askedAt = -1;

  /// O período escolhido pode incluir jornadas que ainda não foram baixadas.
  void _loadForPeriod() {
    final c = widget.controller;
    if (c.historyLoading || c.history.length == _askedAt) return;
    if (!periodNeedsMore(c.history, c.historyTotal, _period, DateTime.now())) return;
    _askedAt = c.history.length;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) c.loadHistory();
    });
  }

  Future<void> _refresh() async {
    _askedAt = -1;
    await widget.controller.loadHistory(reset: true);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final c = widget.controller;
      _loadForPeriod();
      final list = filterHistory(c.history, _period, _status, DateTime.now());
      return RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          key: const PageStorageKey('historico'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.lg + MediaQuery.paddingOf(context).bottom),
          children: [
            Text('Jornadas encerradas', style: context.text.headlineSmall),
            const SizedBox(height: UwSpace.sm),
            UwFilterRow<HistoryPeriod>(
              values: HistoryPeriod.values,
              selected: _period,
              label: (p) => p.label,
              icon: _periodIcon,
              onSelected: (p) => setState(() {
                _period = p;
                _askedAt = -1;
              }),
            ),
            const SizedBox(height: UwSpace.sm),
            UwFilterRow<HistoryStatus>(
              values: HistoryStatus.values,
              selected: _status,
              label: (s) => s.label,
              icon: _statusIcon,
              onSelected: (s) => setState(() => _status = s),
            ),
            const SizedBox(height: UwSpace.md),
            if (list.isEmpty && !c.historyLoading)
              UwEmptyState(
                icon: Icons.history_rounded,
                title: c.history.isEmpty ? 'Nenhuma jornada encerrada.' : 'Nenhuma jornada neste filtro.',
              ),
            if (list.isEmpty && c.historyLoading) const UwSkeleton(height: 120),
            for (final row in list)
              Padding(
                padding: const EdgeInsets.only(bottom: UwSpace.sm),
                child: HistoryCard(controller: c, row: row),
              ),
            if (c.historyLoading && list.isNotEmpty)
              const Center(
                child: Padding(padding: EdgeInsets.all(UwSpace.md), child: CircularProgressIndicator(strokeWidth: 2)),
              ),
            if (!c.historyLoading && c.history.length < c.historyTotal)
              OutlinedButton(onPressed: c.loadHistory, child: const Text('Carregar mais')),
          ],
        ),
      );
    },
  );
}

IconData _periodIcon(HistoryPeriod period) => switch (period) {
  HistoryPeriod.all => Icons.all_inclusive_rounded,
  HistoryPeriod.week => Icons.view_week_outlined,
  HistoryPeriod.month => Icons.calendar_month_outlined,
  HistoryPeriod.quarter => Icons.date_range_outlined,
};

IconData _statusIcon(HistoryStatus status) => switch (status) {
  HistoryStatus.all => Icons.list_alt_rounded,
  HistoryStatus.finished => Icons.check_circle_outline_rounded,
  HistoryStatus.cancelled => Icons.cancel_outlined,
};

/// Uma jornada encerrada. Coletas, entregas e despesas vêm do detalhe (guardado no aparelho),
/// pedido só para os cartões que aparecem na tela.
class HistoryCard extends StatefulWidget {
  const HistoryCard({super.key, required this.controller, required this.row});
  final MotoristaController controller;
  final Json row;

  @override
  State<HistoryCard> createState() => _HistoryCardState();
}

class _HistoryCardState extends State<HistoryCard> {
  HistoryTotals? _totals;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(HistoryCard old) {
    super.didUpdateWidget(old);
    if (old.row['id'] != widget.row['id']) {
      _totals = null;
      _load();
    }
  }

  Future<void> _load() async {
    final id = str(widget.row['id']);
    final detail = await widget.controller.historySummary(id);
    if (mounted && detail != null && id == str(widget.row['id'])) setState(() => _totals = HistoryTotals.of(detail));
  }

  @override
  Widget build(BuildContext context) {
    final row = widget.row;
    final cancelled = isCancelledJourney(row);
    final started = parseDate(row['started_at']);
    final ended = parseDate(row['ended_at']);
    final km = kmLabel(traveledKm(row));
    final totals = _totals;
    final title = [str(row['vehicle_name']), str(row['plate'])].where((e) => e.isNotEmpty).join(' · ');
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => HistoryDetailPage(controller: widget.controller, shiftId: str(row['id']))),
        ),
        child: Padding(
          padding: const EdgeInsets.all(UwSpace.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(child: Text(title.isEmpty ? 'Jornada' : title, style: context.text.titleSmall)),
                  const Icon(Icons.chevron_right_rounded),
                ],
              ),
              const SizedBox(height: UwSpace.xs),
              Align(
                alignment: Alignment.centerLeft,
                child: cancelled
                    ? StatusPill('Cancelada', color: context.uw.danger, icon: Icons.cancel_outlined)
                    : StatusPill('Concluída', color: context.uw.success, icon: Icons.check_circle_outline_rounded),
              ),
              const SizedBox(height: UwSpace.sm),
              UwInfoGrid([
                if (!cancelled) ('Início', formatDateTime(started)),
                ('Término', formatDateTime(ended)),
                if (!cancelled && started != null && ended != null) ('Duração', formatDuration(ended.difference(started))),
                if (!cancelled && km != null) ('Distância', km),
                if (!cancelled && totals != null) ...[
                  ('Coletas e entregas', '${plural(totals.pickups, 'coleta', 'coletas')} · ${plural(totals.deliveries, 'entrega', 'entregas')}'),
                  ('Despesas', formatMoney(totals.expenses)),
                ],
              ]),
            ],
          ),
        ),
      ),
    );
  }
}
