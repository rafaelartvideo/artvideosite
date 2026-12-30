import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/earnings.dart';
import 'package:motorista_union/modules/motorista/domain/job_media.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/presentation/earnings_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

const _statusLabels = {
  'assigned': 'Atribuída',
  'loaded': 'Carregada',
  'arrived': 'No cliente',
  'collected': 'Coletada',
  'received': 'Recebida na assistência',
  'delivered': 'Entregue',
  'cancelled': 'Cancelada',
};

/// Uma jornada encerrada: horários, equipamentos, evidências e despesas.
class HistoryDetailPage extends StatefulWidget {
  const HistoryDetailPage({super.key, required this.controller, required this.shiftId});
  final MotoristaController controller;
  final String shiftId;

  @override
  State<HistoryDetailPage> createState() => _HistoryDetailPageState();
}

class _HistoryDetailPageState extends State<HistoryDetailPage> {
  Json? _data;
  Json? _extras;
  Saved<JourneyEarnings>? _earnings;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
    _loadEarnings();
  }

  Future<void> _loadEarnings() async {
    final value = await widget.controller.journeyEarnings(widget.shiftId);
    if (mounted) setState(() => _earnings = value);
  }

  Future<void> _load() async {
    final c = widget.controller;
    final key = 'history_detail_${c.userId}_${widget.shiftId}';
    try {
      final data = await c.backend.historyDetail(c.org, widget.shiftId);
      await c.local.write(key, data);
      if (mounted) setState(() => _data = data);
    } catch (_) {
      final cached = await c.local.read(key);
      if (!mounted) return;
      setState(() {
        _data = cached;
        if (cached == null) _error = 'Não foi possível carregar os detalhes. Verifique a internet.';
      });
    }
    // Equipamentos e arquivos são um complemento: a falta deles não esconde a jornada.
    try {
      final extras = await c.backend.historyExtras(c.org, widget.shiftId);
      if (mounted) setState(() => _extras = extras);
    } catch (_) {}
  }

  List<MediaItem> _evidences(String jobId) => [
    for (final json in rows(_extras?['media']))
      if (str(json['job_id']) == jobId)
        if (JobMedia.fromJson(json) case final media?)
          media.isVideo
              ? MediaItem.video(title: media.group.title, url: () => widget.controller.mediaUrl(media))
              : MediaItem.remoteImage(title: media.group.title, url: () => widget.controller.mediaUrl(media)),
  ];

  String? _receipt(String expenseId) {
    final row = rows(_extras?['receipts']).where((r) => str(r['expense_id']) == expenseId).firstOrNull;
    return row == null ? null : str(row['path']);
  }

  /// Equipamento da OS quando o servidor informa; senão o texto anotado na coleta.
  String _equipment(Json job, Json? extra) {
    final known = Equipment.fromJson(asJson(extra?['equipment']));
    final named = [known.type, known.brand, known.model].any((p) => p.isNotEmpty);
    return named ? known.label : str(job['pickup_equipment']);
  }

  Widget _job(BuildContext context, int index, Json job) {
    final id = str(job['id']);
    final extra = rows(_extras?['jobs']).where((j) => str(j['id']) == id).firstOrNull;
    final equipment = _equipment(job, extra);
    final evidences = _evidences(id);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: UwSpace.sm,
              runSpacing: UwSpace.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                OperationTag(pickup: job['kind'] == 'pickup', service: extra?['is_service'] == true),
                Text(
                  '${index + 1}. ${job['order_number'] != null
                      ? 'OS #${job['order_number']}'
                      : extra?['is_manual'] == true
                      ? 'Sem OS'
                      : 'Pré-OS'}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                StatusPill(
                  _statusLabels[str(job['status'])] ?? str(job['status']),
                  color: str(job['status']) == 'cancelled' ? context.uw.danger : context.uw.success,
                  icon: str(job['status']) == 'cancelled' ? Icons.cancel_outlined : Icons.check_circle_outline_rounded,
                ),
              ],
            ),
            const SizedBox(height: UwSpace.sm),
            UwInfoGrid([
              if (str(extra?['customer_name'] ?? job['pickup_contact']).isNotEmpty)
                ('Cliente', str(extra?['customer_name'] ?? job['pickup_contact'])),
              ('Equipamento', equipment),
              ('Endereço', str(job['address'])),
              ('Chegada', formatHour(job['arrived_at'])),
              ('Conclusão', formatHour(job['finished_at'] ?? job['collected_at'])),
              if (str(job['recipient']).isNotEmpty) ('Responsável', str(job['recipient'])),
            ]),
            if (evidences.isNotEmpty) ...[
              const SizedBox(height: UwSpace.sm),
              ActionButton(
                style: ActionStyle.outlined,
                onPressed: () => openMediaViewer(context, evidences),
                icon: Icons.photo_library_outlined,
                label: 'Evidências (${evidences.length})',
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// Valores calculados pelo servidor com o consumo do veículo e o último preço de abastecimento
  /// registrado; o que faltar aparece como não configurado.
  Widget _finance(BuildContext context, Json data, List<Json> expenses) {
    final totals = ExpenseTotals.of(expenses);
    final estimate = toDouble(data['fuel_estimate']);
    final quantity = toDouble(data['fuel_quantity']);
    final price = toDouble(data['unit_price']);
    final unit = str(data['fuel_unit'], 'L');
    String number(double v) => v.toStringAsFixed(1).replaceAll('.', ',');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            UwValueRow('Despesas registradas', formatMoney(data['expenses_total'] ?? totals.total)),
            if (totals.fuel > 0) UwValueRow('Abastecimentos', formatMoney(totals.fuel)),
            UwValueRow('Consumo estimado', quantity == null ? notConfigured : '${number(quantity)} $unit', muted: quantity == null),
            UwValueRow(
              'Custo estimado de combustível',
              estimate == null ? notConfigured : formatMoney(estimate),
              muted: estimate == null,
            ),
            if (price != null) UwValueRow('Preço usado por $unit', formatMoney(price)),
            JourneyEarningsRows(_earnings),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final shift = asJson(data?['shift']);
    final jobs = rows(data?['jobs']);
    final expenses = rows(data?['expenses']);
    final started = parseDate(shift['started_at']);
    final ended = parseDate(shift['ended_at']);
    final title = [str(data?['vehicle_name']), str(data?['plate'])].where((e) => e.isNotEmpty).join(' · ');
    return Scaffold(
      appBar: AppBar(title: const Text('Jornada encerrada')),
      body: SafeArea(
        top: false,
        child: data == null
            ? Center(
                child: _error.isEmpty
                    ? const CircularProgressIndicator(strokeWidth: 2)
                    : Padding(padding: const EdgeInsets.all(UwSpace.xl), child: Text(_error, textAlign: TextAlign.center)),
              )
            : ListView(
                padding: const EdgeInsets.all(UwSpace.lg),
                children: [
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(UwSpace.md),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(title.isEmpty ? 'Jornada' : title, style: context.text.titleMedium),
                          const SizedBox(height: UwSpace.sm),
                          if (str(shift['cancel_reason']).isNotEmpty)
                            Text('Cancelada: ${shift['cancel_reason']}', style: TextStyle(color: context.uw.danger))
                          else
                            UwInfoGrid([
                              ('Início', formatDateTime(started)),
                              ('Término', formatDateTime(ended)),
                              if (started != null && ended != null) ('Duração', formatDuration(ended.difference(started))),
                              ('Distância percorrida', kmLabel(traveledKm(shift)) ?? notConfigured),
                              if (kmLabel(shift['planned_geographic_km']) case final planned?) ('Distância prevista', planned),
                            ]),
                        ],
                      ),
                    ),
                  ),
                  if (str(shift['cancel_reason']).isEmpty) ...[
                    const UwSectionTitle('Financeiro da jornada'),
                    _finance(context, data, expenses),
                  ],
                  const SizedBox(height: UwSpace.lg),
                  Text('Equipamentos (${jobs.length})', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: UwSpace.sm),
                  for (final (i, job) in jobs.indexed)
                    Padding(padding: const EdgeInsets.only(bottom: UwSpace.sm), child: _job(context, i, job)),
                  if (expenses.isNotEmpty) ...[
                    const SizedBox(height: UwSpace.sm),
                    Text(
                      'Despesas · ${formatMoney(data['expenses_total'])}',
                      style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                    ),
                    for (final e in expenses)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(str(e['description'])),
                        subtitle: Text(formatMoney(e['amount'])),
                        trailing: switch (_receipt(str(e['id']))) {
                          final path? => IconButton(
                            tooltip: 'Ver comprovante',
                            icon: const Icon(Icons.receipt_long_outlined),
                            onPressed: () => openMediaViewer(context, [
                              MediaItem.remoteImage(title: 'Comprovante', url: () => widget.controller.backend.signedReceiptUrl(path)),
                            ]),
                          ),
                          null => null,
                        },
                      ),
                  ],
                ],
              ),
      ),
    );
  }
}
