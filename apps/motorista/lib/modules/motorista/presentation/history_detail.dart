import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/theme/theme.dart';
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

class HistoryDetailPage extends StatefulWidget {
  const HistoryDetailPage({super.key, required this.controller, required this.shiftId});
  final MotoristaController controller;
  final String shiftId;

  @override
  State<HistoryDetailPage> createState() => _HistoryDetailPageState();
}

class _HistoryDetailPageState extends State<HistoryDetailPage> {
  Json? _data;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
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
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final shift = asJson(data?['shift']);
    final jobs = rows(data?['jobs']);
    final expenses = rows(data?['expenses']);
    final started = parseDate(shift['started_at']);
    final ended = parseDate(shift['ended_at']);
    final km = toDouble(shift['gps_distance_km']);
    return Scaffold(
      appBar: AppBar(title: const Text('Jornada encerrada')),
      body: data == null
          ? Center(child: _error.isEmpty ? const CircularProgressIndicator(strokeWidth: 2) : Padding(padding: const EdgeInsets.all(24), child: Text(_error, textAlign: TextAlign.center)))
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
              children: [
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text([str(data['vehicle_name']), str(data['plate'])].where((e) => e.isNotEmpty).join(' · '), style: const TextStyle(fontWeight: FontWeight.w800)),
                        const SizedBox(height: 6),
                        if (str(shift['cancel_reason']).isNotEmpty)
                          Text('Cancelada: ${shift['cancel_reason']}', style: TextStyle(color: context.uw.danger))
                        else ...[
                          Text('Início ${formatDateTime(started)}', style: const TextStyle(fontSize: 13)),
                          Text('Término ${formatDateTime(ended)}', style: const TextStyle(fontSize: 13)),
                          if (started != null && ended != null) Text('Duração ${formatDuration(ended.difference(started))}', style: const TextStyle(fontSize: 13)),
                          if (km != null) Text('Distância ${km.toStringAsFixed(1).replaceAll('.', ',')} km', style: const TextStyle(fontSize: 13)),
                        ],
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Text('Paradas (${jobs.length})', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
                const SizedBox(height: 8),
                for (final (i, job) in jobs.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${i + 1}. ${job['kind'] == 'pickup' ? 'Coleta' : 'Entrega'} · ${job['order_number'] == null ? 'Pré-OS' : 'OS ${job['order_number']}'}',
                                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                                  ),
                                ),
                                StatusPill(_statusLabels[str(job['status'])] ?? str(job['status'])),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(str(job['address']), style: TextStyle(color: context.uw.muted, fontSize: 12)),
                            const SizedBox(height: 6),
                            Text('Chegada ${formatHour(job['arrived_at'])} · Conclusão ${formatHour(job['finished_at'] ?? job['collected_at'])}', style: const TextStyle(fontSize: 12)),
                            if (str(job['recipient']).isNotEmpty) Text('Responsável: ${job['recipient']}', style: const TextStyle(fontSize: 12)),
                          ],
                        ),
                      ),
                    ),
                  ),
                if (expenses.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text('Despesas · ${formatMoney(data['expenses_total'])}', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  for (final e in expenses)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(str(e['description'])),
                      trailing: Text(formatMoney(e['amount']), style: const TextStyle(fontWeight: FontWeight.w700)),
                    ),
                ],
              ],
            ),
    );
  }
}
