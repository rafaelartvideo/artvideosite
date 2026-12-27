import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/history_filter.dart';
import 'package:motorista_union/modules/motorista/presentation/history_detail.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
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
      final muted = TextStyle(color: context.uw.muted);
      return RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          key: const PageStorageKey('historico'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.lg + MediaQuery.paddingOf(context).bottom),
          children: [
            Text('Jornadas encerradas', style: context.text.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: UwSpace.sm),
            _Chips<HistoryPeriod>(
              values: HistoryPeriod.values,
              selected: _period,
              label: (p) => p.label,
              onSelected: (p) => setState(() {
                _period = p;
                _askedAt = -1;
              }),
            ),
            const SizedBox(height: UwSpace.sm),
            _Chips<HistoryStatus>(
              values: HistoryStatus.values,
              selected: _status,
              label: (s) => s.label,
              onSelected: (s) => setState(() => _status = s),
            ),
            const SizedBox(height: UwSpace.md),
            if (list.isEmpty && !c.historyLoading)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: UwSpace.xl),
                child: Center(
                  child: Text(
                    c.history.isEmpty ? 'Nenhuma jornada encerrada.' : 'Nenhuma jornada neste filtro.',
                    style: muted,
                  ),
                ),
              ),
            for (final row in list)
              Padding(
                padding: const EdgeInsets.only(bottom: UwSpace.sm),
                child: HistoryCard(controller: c, row: row),
              ),
            if (c.historyLoading)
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

class _Chips<T> extends StatelessWidget {
  const _Chips({required this.values, required this.selected, required this.label, required this.onSelected});
  final List<T> values;
  final T selected;
  final String Function(T) label;
  final ValueChanged<T> onSelected;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: UwSpace.sm,
    runSpacing: UwSpace.xs,
    children: [
      for (final v in values)
        ChoiceChip(label: Text(label(v)), selected: v == selected, showCheckmark: false, onSelected: (_) => onSelected(v)),
    ],
  );
}

class HistoryCard extends StatelessWidget {
  const HistoryCard({super.key, required this.controller, required this.row});
  final MotoristaController controller;
  final Json row;

  @override
  Widget build(BuildContext context) {
    final cancelled = isCancelledJourney(row);
    final started = parseDate(row['started_at']);
    final ended = parseDate(row['ended_at']);
    final km = toDouble(row['gps_distance_km']);
    final title = [str(row['vehicle_name']), str(row['plate'])].where((e) => e.isNotEmpty).join(' · ');
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => HistoryDetailPage(controller: controller, shiftId: str(row['id']))),
        ),
        child: Padding(
          padding: const EdgeInsets.all(UwSpace.md),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title.isEmpty ? 'Jornada' : title, style: const TextStyle(fontWeight: FontWeight.w700)),
                    const SizedBox(height: UwSpace.xs),
                    if (cancelled) ...[
                      Text(formatDateTime(ended), style: muted),
                      const SizedBox(height: UwSpace.xs),
                      StatusPill('Cancelada', color: context.uw.danger),
                    ] else ...[
                      Text(formatPeriod(started, ended), style: muted),
                      Text(
                        [
                          if (started != null && ended != null) formatDuration(ended.difference(started)),
                          if (km != null) '${km.toStringAsFixed(1).replaceAll('.', ',')} km',
                        ].join(' · '),
                        style: muted,
                      ),
                    ],
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded),
            ],
          ),
        ),
      ),
    );
  }
}
