import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/presentation/expenses.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/operation_sheet.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/sync_banners.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Próxima ação da jornada, mostrada na barra fixa (e omitida no cartão da parada).
class NextAction {
  const NextAction({required this.group, required this.move, required this.confirm});
  final String group;
  final List<Stop> move;
  final List<Stop> confirm;
}

NextAction? nextActionOf(List<StopGroup> groups, {required bool journeyStarted}) {
  for (final group in groups) {
    final confirm = group.stops.where((s) => stepFor(s, journeyStarted: journeyStarted) == StopStep.confirmOperation).toList();
    final move = group.stops.where((s) => canStartDisplacement(s, journeyStarted: journeyStarted)).toList();
    if (confirm.isNotEmpty || move.isNotEmpty) return NextAction(group: group.key, move: move, confirm: confirm);
  }
  return null;
}

String moveLabel(List<Stop> stops) => stops.any((s) => !s.isPickup) ? 'Saí para o endereço (carregado)' : 'Saí para o endereço';

String confirmLabel(List<Stop> stops) {
  final pick = stops.where((s) => s.isPickup).length;
  final drop = stops.length - pick;
  if (pick > 0 && drop > 0) return 'Confirmar coleta e entrega';
  final what = pick > 0 ? 'coleta' : 'entrega';
  return stops.length > 1 ? 'Confirmar $what (${stops.length})' : 'Confirmar $what';
}

Future<void> _move(MotoristaController c, List<Stop> stops) async {
  for (final stop in stops) {
    await c.startDisplacement(stop);
  }
}

const journeyRouteName = '/motorista/jornada';

Future<void> openJourney(BuildContext context, MotoristaController controller) => Navigator.of(context).push(
  MaterialPageRoute<void>(
    settings: const RouteSettings(name: journeyRouteName),
    builder: (_) => JourneyPage(controller: controller),
  ),
);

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
        final next = journey.started ? nextActionOf(groups, journeyStarted: true) : null;
        final title = [journey.vehicleName, journey.vehiclePlate].where((e) => e.isNotEmpty).join(' · ');
        return Scaffold(
          appBar: AppBar(
            title: Text(title.isEmpty ? 'Jornada' : title, overflow: TextOverflow.ellipsis),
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
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
              children: [
                SyncBanners(controller: c),
                PermissionsBanner(controller: c),
                _Header(controller: c, journey: journey),
                const SizedBox(height: 10),
                for (final (index, group) in groups.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: StopGroupCard(
                      controller: c,
                      journey: journey,
                      group: group,
                      index: index + 1,
                      actionInBar: next?.group == group.key,
                    ),
                  ),
                if (groups.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(24),
                    child: Center(child: Text('Nenhuma operação nesta jornada.', style: TextStyle(color: context.uw.muted))),
                  ),
              ],
            ),
          ),
          bottomNavigationBar: _ActionBar(controller: c, journey: journey, next: next, onFinish: () => _finish(context, c)),
        );
      },
    ),
  );

  Future<void> _finish(BuildContext context, MotoristaController c) async {
    final notes = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Finalizar jornada?'),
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
            child: const Text('Finalizar'),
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

/// Barra fixa com a ação do momento: iniciar, próxima etapa ou finalizar.
class _ActionBar extends StatelessWidget {
  const _ActionBar({required this.controller, required this.journey, required this.next, required this.onFinish});
  final MotoristaController controller;
  final Journey journey;
  final NextAction? next;
  final VoidCallback onFinish;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    const height = Size.fromHeight(52);
    final filled = FilledButton.styleFrom(minimumSize: height);
    final Widget? button;
    if (!journey.started) {
      final phase = c.startPhase;
      button = ActionButton(
        buttonStyle: filled,
        label: 'Iniciar jornada',
        icon: Icons.play_arrow_rounded,
        loading: c.busy || phase != StartPhase.idle,
        loadingLabel: phase == StartPhase.locating ? 'Obtendo localização...' : 'Iniciando jornada...',
        // Sem permissão essencial o botão leva à tela de permissões em vez de falhar.
        onPressed: journey.activeStops.isEmpty
            ? null
            : c.permissionReport.canStart
            ? c.startJourney
            : () => openPermissions(context, c),
      );
    } else if (next != null && next!.confirm.isNotEmpty) {
      button = ActionButton(
        buttonStyle: filled,
        label: confirmLabel(next!.confirm),
        icon: Icons.photo_camera_outlined,
        loading: c.busy,
        onPressed: () => showOperationSheet(context, c, next!.confirm),
      );
    } else if (next != null) {
      button = ActionButton(
        buttonStyle: filled,
        label: moveLabel(next!.move),
        icon: Icons.local_shipping_outlined,
        loading: c.busy,
        onPressed: () => _move(c, next!.move),
      );
    } else if (canFinishJourney(journey.activeStops)) {
      button = ActionButton(
        buttonStyle: filled,
        label: 'Finalizar jornada',
        icon: Icons.flag_rounded,
        loading: c.busy,
        onPressed: onFinish,
      );
    } else {
      button = null;
    }
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
        child: button ??
            Text(
              'A jornada pode ser finalizada quando as coletas forem recebidas na assistência.',
              textAlign: TextAlign.center,
              style: TextStyle(color: context.uw.muted, fontSize: 12),
            ),
      ),
    );
  }
}

/// Resumo compacto: situação, GPS real, paradas, andamento e horários.
class _Header extends StatelessWidget {
  const _Header({required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  Widget build(BuildContext context) {
    final p = journey.progress;
    final muted = TextStyle(color: context.uw.muted, fontSize: 12);
    final planned = journey.plannedStartAt == null ? null : 'Previsto ${formatDateTime(journey.plannedStartAt)}';
    final started = journey.started ? 'Iniciada ${formatHour(journey.startedAt)}' : null;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                StatusPill(journeyStatusLabel(journey), color: journey.startPending ? context.uw.warning : context.uw.success),
                if (journey.started) GpsBadge(state: controller.gpsState),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              '${plural(groupStops(journey.stops).length, 'parada', 'paradas')} · ${plural(journey.equipmentCount, 'equipamento', 'equipamentos')}',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(99),
              child: LinearProgressIndicator(
                value: p.total == 0 ? 0 : p.done / p.total,
                minHeight: 6,
                backgroundColor: context.scheme.surfaceContainerHighest,
              ),
            ),
            const SizedBox(height: 4),
            Text('${p.done} de ${p.total} concluídos', style: muted),
            const SizedBox(height: 2),
            Text([?planned, ?started].join(' · '), style: muted),
            if (journey.originAddress.isNotEmpty && !journey.started) Text('Origem: ${journey.originAddress}', style: muted),
            if (journey.started && !controller.tracking.running && controller.tracking.error.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(controller.tracking.error, style: TextStyle(color: context.uw.danger, fontSize: 12)),
              TextButton(onPressed: controller.refresh, child: const Text('Tentar ligar o GPS')),
            ],
          ],
        ),
      ),
    );
  }
}

class GpsBadge extends StatelessWidget {
  const GpsBadge({super.key, required this.state});
  final GpsState state;

  @override
  Widget build(BuildContext context) {
    final (icon, color) = switch (state) {
      GpsState.active => (Icons.gps_fixed_rounded, context.uw.success),
      GpsState.locating => (Icons.gps_not_fixed_rounded, context.scheme.primary),
      GpsState.noSignal => (Icons.gps_off_rounded, context.uw.danger),
      GpsState.offline => (Icons.cloud_off_rounded, context.uw.warning),
      GpsState.syncing => (Icons.sync_rounded, context.scheme.primary),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(99)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: color),
          const SizedBox(width: 4),
          Text(state.label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}

/// Parada (endereço) com todos os equipamentos do mesmo endereço.
class StopGroupCard extends StatelessWidget {
  const StopGroupCard({
    super.key,
    required this.controller,
    required this.journey,
    required this.group,
    required this.index,
    this.actionInBar = false,
  });
  final MotoristaController controller;
  final Journey journey;
  final StopGroup group;
  final int index;

  /// A ação desta parada já está na barra fixa.
  final bool actionInBar;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final started = journey.started;
    final steps = {for (final s in group.stops) s.id: stepFor(s, journeyStarted: started)};
    final toMove = group.stops.where((s) => canStartDisplacement(s, journeyStarted: started)).toList();
    final toConfirm = group.stops.where((s) => steps[s.id] == StopStep.confirmOperation).toList();
    final done = group.stops.where((s) => s.closed || s.driverDone).length;
    final complete = done == group.stops.length;
    final start = group.stops.map((s) => s.windowStart).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isBefore(a) ? b : a);
    final end = group.stops.map((s) => s.windowEnd).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isAfter(a) ? b : a);
    final point = group.stops.where((s) => s.latitude != null && s.longitude != null).firstOrNull;
    final meta = [
      if (group.stops.length > 1) '$done de ${group.stops.length} concluídos',
      if (start != null) 'Janela ${formatHour(start)}${end == null ? '' : '–${formatHour(end)}'}',
    ].join(' · ');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  radius: 11,
                  backgroundColor: complete ? context.uw.success : context.scheme.primary,
                  child: complete
                      ? Icon(Icons.check_rounded, size: 14, color: context.scheme.onPrimary)
                      : Text('$index', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: context.scheme.onPrimary)),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        group.address.isEmpty ? 'Endereço não informado' : group.address,
                        style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                      ),
                      if (meta.isNotEmpty) Text(meta, style: TextStyle(color: context.uw.muted, fontSize: 12)),
                    ],
                  ),
                ),
              ],
            ),
            const Divider(height: 16),
            for (final stop in group.stops) ...[
              _StopRow(controller: c, stop: stop, step: steps[stop.id]!),
              if (stop != group.stops.last) const Divider(height: 14),
            ],
            if ((group.address.isNotEmpty || point != null) && !complete) ...[
              const SizedBox(height: 8),
              ActionButton(
                style: ActionStyle.outlined,
                label: 'Navegar no Google Maps',
                icon: Icons.navigation_rounded,
                onPressed: () => openMaps(context, group.address, latitude: point?.latitude, longitude: point?.longitude),
              ),
            ],
            if (!actionInBar && toMove.isNotEmpty) ...[
              const SizedBox(height: 8),
              ActionButton(
                style: ActionStyle.outlined,
                label: moveLabel(toMove),
                icon: Icons.local_shipping_outlined,
                onPressed: c.busy ? null : () => _move(c, toMove),
              ),
            ],
            if (!actionInBar && toConfirm.isNotEmpty) ...[
              const SizedBox(height: 8),
              ActionButton(
                label: confirmLabel(toConfirm),
                icon: Icons.photo_camera_outlined,
                onPressed: c.busy ? null : () => showOperationSheet(context, c, toConfirm),
              ),
            ],
          ],
        ),
      ),
    );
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
    final file = controller.labelFile(stop);
    final muted = TextStyle(color: context.uw.muted, fontSize: 12);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        LabelThumb(file: file, size: 48, title: stop.orderLabel),
        if (file != null) const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 6,
                runSpacing: 2,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  OperationTag(pickup: stop.isPickup),
                  Text(stop.orderLabel, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                ],
              ),
              const SizedBox(height: 2),
              Text(stop.equipment.label, style: const TextStyle(fontSize: 13)),
              if (stop.customerName.isNotEmpty) Text(stop.customerName, style: muted),
              if (stop.notes.isNotEmpty) Text('Obs.: ${stop.notes}', style: muted),
              const SizedBox(height: 4),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: [
                  StatusPill(label, color: tone),
                  if (step == StopStep.notReleased) StatusPill('Não liberado para entrega', color: context.uw.warning),
                  if (stop.pendingSync) const SyncChip(pending: true),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}
