import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/expenses.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/operation_sheet.dart';
import 'package:motorista_union/modules/motorista/presentation/sync_banners.dart';

class JourneyPage extends StatelessWidget {
  const JourneyPage({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => MessageListener(
    source: controller,
    child: ListenableBuilder(
      listenable: Listenable.merge([controller, controller.engine, controller.tracking]),
      builder: (context, _) {
        final c = controller;
        final journey = c.journey;
        if (journey == null) {
          return Scaffold(
            appBar: AppBar(title: const Text('Jornada')),
            body: const Center(child: Text('Esta jornada não está mais disponível.')),
          );
        }
        final groups = groupStops(journey.stops);
        final p = journey.progress;
        final canFinish = journey.started && canFinishJourney(journey.activeStops);
        return Scaffold(
          appBar: AppBar(
            title: Text(journey.vehicleName.isEmpty ? 'Jornada' : journey.vehicleName),
            actions: [
              if (journey.started)
                IconButton(
                  tooltip: 'Despesas',
                  icon: const Icon(Icons.receipt_long_outlined),
                  onPressed: () => showExpenses(context, c, journey),
                ),
            ],
          ),
          body: RefreshIndicator(
            onRefresh: c.refresh,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
              children: [
                SyncBanners(controller: c),
                _Summary(journey: journey, done: p.done, total: p.total),
                const SizedBox(height: 12),
                if (!journey.started) _StartPanel(controller: c, journey: journey),
                if (journey.started) _TrackingPanel(controller: c),
                const SizedBox(height: 8),
                for (final (index, group) in groups.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: StopGroupCard(controller: c, journey: journey, group: group, index: index + 1),
                  ),
                if (groups.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(24),
                    child: Center(child: Text('Nenhuma operação nesta jornada.', style: TextStyle(color: context.uw.muted))),
                  ),
                if (journey.started) ...[
                  const SizedBox(height: 8),
                  FilledButton.icon(
                    onPressed: c.busy || !canFinish ? null : () => _finish(context, c),
                    icon: const Icon(Icons.flag_rounded, size: 18),
                    label: const Text('Encerrar jornada'),
                  ),
                  if (!canFinish)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        'Disponível quando todas as operações terminarem e as coletas forem recebidas na assistência.',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: context.uw.muted, fontSize: 12),
                      ),
                    ),
                ],
              ],
            ),
          ),
        );
      },
    ),
  );

  Future<void> _finish(BuildContext context, MotoristaController c) async {
    final notes = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Encerrar jornada?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('O rastreamento será desligado e a jornada vai para o histórico.'),
            const SizedBox(height: 12),
            TextField(controller: notes, maxLines: 2, decoration: const InputDecoration(labelText: 'Observações (opcional)')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(110, 44)),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Encerrar'),
          ),
        ],
      ),
    );
    final text = notes.text;
    notes.dispose();
    if (confirmed != true) return;
    await c.finishJourney(text);
    if (context.mounted && c.journey == null) Navigator.of(context).maybePop();
  }
}

class _Summary extends StatelessWidget {
  const _Summary({required this.journey, required this.done, required this.total});
  final Journey journey;
  final int done;
  final int total;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  [journey.vehicleName, journey.vehiclePlate].where((e) => e.isNotEmpty).join(' · '),
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
              StatusPill(journeyStatusLabel(journey), color: journey.startPending ? context.uw.warning : context.uw.success),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            '${groupStops(journey.stops).length} paradas · ${journey.equipmentCount} equipamentos · $done de $total concluídos',
            style: TextStyle(color: context.uw.muted, fontSize: 13),
          ),
          const SizedBox(height: 4),
          Text(
            journey.started ? 'Início ${formatDateTime(journey.startedAt)}' : 'Início previsto ${formatDateTime(journey.plannedStartAt)}',
            style: TextStyle(color: context.uw.muted, fontSize: 12),
          ),
          if (journey.originAddress.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text('Origem: ${journey.originAddress}', style: TextStyle(color: context.uw.muted, fontSize: 12)),
            ),
        ],
      ),
    ),
  );
}

/// Antes de iniciar: permissões e botão. O rastreamento só começa aqui.
class _StartPanel extends StatelessWidget {
  const _StartPanel({required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final report = c.permissionReport;
    final hasOperations = journey.activeStops.isNotEmpty;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!journey.usesTraccarClient)
          InfoBanner(
            icon: Icons.gps_off_rounded,
            color: context.uw.danger,
            text: 'O rastreador deste veículo não é um celular com o aplicativo. Peça ao escritório para vincular o aplicativo do motorista à jornada.',
          ),
        if (!report.complete) ...[
          const SizedBox(height: 8),
          _PermissionCard(controller: c),
        ],
        const SizedBox(height: 8),
        FilledButton.icon(
          onPressed: c.busy || !hasOperations || !journey.usesTraccarClient ? null : c.startJourney,
          icon: c.busy
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.play_arrow_rounded),
          label: const Text('Iniciar jornada'),
        ),
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            'O rastreamento por GPS começa ao iniciar e termina ao encerrar. Fora da jornada o aplicativo não rastreia.',
            textAlign: TextAlign.center,
            style: TextStyle(color: context.uw.muted, fontSize: 12),
          ),
        ),
      ],
    );
  }
}

class _PermissionCard extends StatelessWidget {
  const _PermissionCard({required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final report = c.permissionReport;
    final perms = c.permissions;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.shield_outlined, color: context.uw.warning, size: 20),
                const SizedBox(width: 8),
                const Text('Permissões do rastreamento', style: TextStyle(fontWeight: FontWeight.w800)),
              ],
            ),
            const SizedBox(height: 8),
            for (final line in report.guidance)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('•  '),
                    Expanded(child: Text(line, style: const TextStyle(fontSize: 13))),
                  ],
                ),
              ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (!report.location)
                  OutlinedButton(
                    style: _compact(),
                    onPressed: () async {
                      await perms.requestLocation();
                      await c.refreshPermissions();
                    },
                    child: const Text('Permitir localização'),
                  ),
                if (report.location && !report.background)
                  OutlinedButton(
                    style: _compact(),
                    onPressed: () async {
                      await perms.requestBackground();
                      await c.refreshPermissions();
                    },
                    child: const Text('Permitir o tempo todo'),
                  ),
                if (!report.notifications)
                  OutlinedButton(
                    style: _compact(),
                    onPressed: () async {
                      await perms.requestNotifications();
                      await c.refreshPermissions();
                    },
                    child: const Text('Permitir avisos'),
                  ),
                if (!report.batteryUnrestricted)
                  OutlinedButton(
                    style: _compact(),
                    onPressed: () async {
                      await perms.requestBatteryExemption();
                      await c.refreshPermissions();
                    },
                    child: const Text('Sem otimização de bateria'),
                  ),
                TextButton(onPressed: perms.openSettings, child: const Text('Abrir configurações')),
              ],
            ),
          ],
        ),
      ),
    );
  }

  ButtonStyle _compact() => OutlinedButton.styleFrom(minimumSize: const Size(0, 38), padding: const EdgeInsets.symmetric(horizontal: 12));
}

class _TrackingPanel extends StatelessWidget {
  const _TrackingPanel({required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final running = c.tracking.running;
    final report = c.permissionReport;
    return Column(
      children: [
        InfoBanner(
          icon: running ? Icons.gps_fixed_rounded : Icons.gps_off_rounded,
          color: running ? context.uw.success : context.uw.warning,
          text: running
              ? 'Rastreamento ativo. Pode bloquear a tela e abrir o Google Maps.'
              : (c.tracking.error.isNotEmpty ? c.tracking.error : 'Rastreamento parado. Verifique o GPS e as permissões.'),
        ),
        if (!report.complete) ...[const SizedBox(height: 8), _PermissionCard(controller: c)],
      ],
    );
  }
}

/// Parada (endereço) com todos os equipamentos do mesmo endereço e a ação do momento.
class StopGroupCard extends StatelessWidget {
  const StopGroupCard({super.key, required this.controller, required this.journey, required this.group, required this.index});
  final MotoristaController controller;
  final Journey journey;
  final StopGroup group;
  final int index;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final started = journey.started;
    final steps = {for (final s in group.stops) s.id: stepFor(s, journeyStarted: started)};
    final toMove = group.stops.where((s) => canStartDisplacement(s, journeyStarted: started)).toList();
    final toArrive = group.stops.where((s) => steps[s.id] == StopStep.confirmArrival).toList();
    final toConfirm = group.stops.where((s) => steps[s.id] == StopStep.confirmOperation).toList();
    final done = group.stops.every((s) => s.closed || s.driverDone);
    final multiple = group.stops.length > 1;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  radius: 13,
                  backgroundColor: done ? context.uw.success : context.scheme.primary,
                  child: done
                      ? Icon(Icons.check_rounded, size: 16, color: context.scheme.onPrimary)
                      : Text('$index', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: context.scheme.onPrimary)),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(group.address.isEmpty ? 'Endereço não informado' : group.address, style: const TextStyle(fontWeight: FontWeight.w700)),
                      if (multiple)
                        Text('${group.equipmentCount} equipamentos neste endereço', style: TextStyle(color: context.uw.muted, fontSize: 12)),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            for (final stop in group.stops) ...[
              _StopRow(controller: c, stop: stop, step: steps[stop.id]!),
              if (stop != group.stops.last) const Divider(height: 16),
            ],
            const SizedBox(height: 10),
            if (group.address.isNotEmpty && !done)
              OutlinedButton.icon(
                onPressed: () => openMaps(context, group.address),
                icon: const Icon(Icons.navigation_rounded, size: 18),
                label: const Text('Navegar no Google Maps'),
              ),
            if (toMove.isNotEmpty) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: c.busy ? null : () => _move(toMove),
                icon: const Icon(Icons.local_shipping_outlined, size: 18),
                label: Text(toMove.any((s) => !s.isPickup) ? 'Saí para o endereço (carregado)' : 'Saí para o endereço'),
              ),
            ],
            if (toArrive.isNotEmpty) ...[
              const SizedBox(height: 8),
              FilledButton.icon(
                onPressed: c.busy ? null : () => c.confirmArrival(toArrive),
                icon: const Icon(Icons.where_to_vote_outlined, size: 18),
                label: Text(toArrive.length > 1 ? 'Cheguei (${toArrive.length} equipamentos)' : 'Cheguei ao endereço'),
              ),
            ],
            if (toConfirm.isNotEmpty) ...[
              const SizedBox(height: 8),
              FilledButton.icon(
                onPressed: c.busy ? null : () => showOperationSheet(context, c, toConfirm),
                icon: const Icon(Icons.photo_camera_outlined, size: 18),
                label: Text(_confirmLabel(toConfirm)),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Future<void> _move(List<Stop> stops) async {
    for (final stop in stops) {
      await controller.startDisplacement(stop);
    }
  }

  String _confirmLabel(List<Stop> stops) {
    final pick = stops.where((s) => s.isPickup).length;
    final drop = stops.length - pick;
    if (pick > 0 && drop > 0) return 'Confirmar coleta e entrega';
    final what = pick > 0 ? 'coleta' : 'entrega';
    return stops.length > 1 ? 'Confirmar $what (${stops.length})' : 'Confirmar $what';
  }
}

class _StopRow extends StatelessWidget {
  const _StopRow({required this.controller, required this.stop, required this.step});
  final MotoristaController controller;
  final Stop stop;
  final StopStep step;

  @override
  Widget build(BuildContext context) {
    final tone = switch (step) {
      StopStep.done || StopStep.awaitingReception => context.uw.success,
      StopStep.notReleased => context.uw.warning,
      StopStep.cancelled => context.uw.danger,
      _ => context.scheme.primary,
    };
    final label = stop.pendingSync && step != StopStep.done ? '${stop.statusLabel} · aguardando envio' : stop.statusLabel;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        LabelThumb(file: controller.labelFile(stop)),
        if (controller.labelFile(stop) != null) const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(stop.isPickup ? Icons.south_west_rounded : Icons.north_east_rounded, size: 16, color: context.uw.muted),
                  const SizedBox(width: 4),
                  Expanded(child: Text(stopTitle(stop), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13))),
                ],
              ),
              const SizedBox(height: 2),
              Text(stop.equipment.label, style: const TextStyle(fontSize: 13)),
              if (stop.customerName.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Row(
                    children: [
                      Expanded(child: Text(stop.customerName, style: TextStyle(color: context.uw.muted, fontSize: 12))),
                      if (stop.customerPhone.isNotEmpty)
                        InkWell(
                          onTap: () => callPhone(context, stop.customerPhone),
                          child: Padding(
                            padding: const EdgeInsets.all(4),
                            child: Icon(Icons.call_outlined, size: 18, color: context.scheme.primary),
                          ),
                        ),
                    ],
                  ),
                ),
              if (stop.notes.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text('Obs.: ${stop.notes}', style: TextStyle(color: context.uw.muted, fontSize: 12)),
                ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: [
                  StatusPill(label, color: tone),
                  if (step == StopStep.notReleased)
                    StatusPill('Não liberado para entrega', color: context.uw.warning),
                  if (stop.pendingSync) const SyncChip(pending: true),
                ],
              ),
              if (stop.windowStart != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Janela: ${formatHour(stop.windowStart)}${stop.windowEnd == null ? '' : ' – ${formatHour(stop.windowEnd)}'}',
                    style: TextStyle(color: context.uw.muted, fontSize: 12),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}
