import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/presentation/incident_sheet.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/operation_sheet.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_media.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

Future<void> _move(MotoristaController c, List<Stop> stops) async {
  for (final stop in stops) {
    await c.startDisplacement(stop);
  }
}

/// Parada (endereço) com os equipamentos do mesmo endereço, cada um com a própria ação.
class StopGroupCard extends StatelessWidget {
  const StopGroupCard({super.key, required this.controller, required this.journey, required this.group, required this.index});
  final MotoristaController controller;
  final Journey journey;
  final StopGroup group;
  final int index;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final done = group.stops.where((s) => s.closed || s.driverDone).length;
    final complete = done == group.stops.length;
    final start = group.stops.map((s) => s.windowStart).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isBefore(a) ? b : a);
    final end = group.stops.map((s) => s.windowEnd).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isAfter(a) ? b : a);
    final meta = [
      if (group.stops.length > 1) '$done de ${group.stops.length} concluídos',
      if (start != null) 'Janela ${formatHour(start)}${end == null ? '' : '–${formatHour(end)}'}',
    ].join(' · ');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  radius: 12,
                  backgroundColor: complete ? context.uw.success : context.scheme.primary,
                  child: complete
                      ? Icon(Icons.check_rounded, size: 16, color: context.scheme.onPrimary)
                      : Text('$index', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: context.scheme.onPrimary)),
                ),
                const SizedBox(width: UwSpace.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        group.address.isEmpty ? 'Endereço não informado' : group.address,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      if (meta.isNotEmpty) Text(meta, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
                    ],
                  ),
                ),
              ],
            ),
            for (final stop in group.stops) ...[
              const Divider(height: UwSpace.xl),
              EquipmentCard(controller: c, journey: journey, group: group, stop: stop),
            ],
          ],
        ),
      ),
    );
  }
}

/// Um equipamento (OS): identificação, situação, ações e a confirmação dele.
class EquipmentCard extends StatelessWidget {
  const EquipmentCard({super.key, required this.controller, required this.journey, required this.group, required this.stop});
  final MotoristaController controller;
  final Journey journey;
  final StopGroup group;
  final Stop stop;

  /// Como a operação terminou, para não sobrar dúvida nem um botão repetido.
  String get _outcome {
    if (!stop.driverDone && !stop.closed) return '';
    final at = stop.isPickup ? stop.collectedAt : stop.finishedAt;
    return [
      stop.isPickup ? 'Coletado' : 'Entregue',
      if (at != null) 'às ${formatHour(at)}',
      if (stop.recipient.isNotEmpty) '· ${stop.recipient}',
    ].join(' ');
  }

  /// Leva à parada deste equipamento. Sem etapa própria de deslocamento: abrir a rota já
  /// registra a saída para o endereço (todas as operações dele).
  void _navigate(BuildContext context) {
    final started = journey.started;
    final toMove = group.stops.where((s) => canStartDisplacement(s, journeyStarted: started)).toList();
    if (toMove.isNotEmpty) unawaited(_move(controller, toMove));
    final point = stop.latitude != null && stop.longitude != null
        ? stop
        : group.stops.where((s) => s.latitude != null && s.longitude != null).firstOrNull;
    openMaps(context, stop.address, latitude: point?.latitude, longitude: point?.longitude);
  }

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final step = stepFor(stop, journeyStarted: journey.started);
    final moving = stop.displacementAt != null || stop.status == 'arrived';
    final (tone, statusIcon) = switch (step) {
      StopStep.done || StopStep.awaitingReception => (context.uw.success, Icons.check_circle_outline_rounded),
      StopStep.notReleased => (context.uw.warning, Icons.lock_outline_rounded),
      StopStep.cancelled => (context.uw.danger, Icons.cancel_outlined),
      _ when moving => (context.uw.pickup, Icons.local_shipping_outlined),
      _ => (context.uw.warning, Icons.schedule_rounded),
    };
    final status = stop.statusText(journeyStarted: journey.started);
    final label = stop.pendingSync && step != StopStep.done ? '$status · aguardando envio' : status;
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final incidents = c.incidentsOf(stop.id);
    final open = incidents.where((i) => i.open).length;
    final failed = c.failedFor(stop.id);
    final outcome = _outcome;
    final hasTags = step == StopStep.notReleased || (stop.collectPayment && step == StopStep.confirmOperation) || open > 0 || stop.pendingSync;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            LabelThumb(file: c.labelFile(stop), size: 56, title: stop.orderLabel),
            const SizedBox(width: UwSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(stop.orderLabel, style: context.text.titleMedium),
                  const SizedBox(height: UwSpace.xs),
                  Wrap(
                    spacing: UwSpace.sm,
                    runSpacing: UwSpace.xs,
                    children: [OperationTag(pickup: stop.isPickup), StatusPill(label, color: tone, icon: statusIcon)],
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: UwSpace.sm),
        UwInfoGrid([
          ('Equipamento', stop.equipment.type),
          ('Marca', stop.equipment.brand),
          ('Modelo', stop.equipment.model),
          ('Cliente', stop.customerName),
        ]),
        if (stop.notes.isNotEmpty) ...[const SizedBox(height: UwSpace.sm), UwInfo('Observações', stop.notes)],
        if (outcome.isNotEmpty) ...[const SizedBox(height: UwSpace.xs), Text(outcome, style: muted)],
        if (hasTags) ...[
          const SizedBox(height: UwSpace.sm),
          Wrap(
            spacing: UwSpace.sm,
            runSpacing: UwSpace.xs,
            children: [
              if (step == StopStep.notReleased)
                StatusPill('Não liberado para entrega', color: context.uw.warning, icon: Icons.lock_outline_rounded),
              if (stop.collectPayment && step == StopStep.confirmOperation)
                StatusPill('Pagamento no ato', color: context.uw.warning, icon: Icons.payments_outlined),
              if (open > 0)
                StatusPill(
                  plural(open, 'ocorrência aberta', 'ocorrências abertas'),
                  color: context.uw.warning,
                  icon: Icons.report_problem_outlined,
                ),
              if (stop.pendingSync) const SyncChip(pending: true),
            ],
          ),
        ],
        for (final op in failed) ...[
          const SizedBox(height: UwSpace.sm),
          InfoBanner(
            icon: Icons.error_outline_rounded,
            color: context.uw.danger,
            text: 'Registro recusado pelo servidor: ${op.error ?? 'sem detalhes'}',
            action: Wrap(
              children: [
                TextButton(onPressed: () => c.retryFailed(op.id), child: const Text('Tentar de novo')),
                TextButton(onPressed: () => c.discardFailed(op.id), child: const Text('Descartar')),
              ],
            ),
          ),
        ],
        if (step != StopStep.cancelled) ...[
          const SizedBox(height: UwSpace.sm),
          UwEqualRow(
            children: [
              UwTileButton(
                icon: Icons.photo_library_outlined,
                label: 'Fotos',
                tooltip: 'Fotos e vídeos',
                onPressed: () => openStopMedia(context, c, stop),
              ),
              UwTileButton(
                icon: Icons.report_problem_outlined,
                label: 'Ocorrência',
                onPressed: journey.started && (!stop.closed || incidents.isNotEmpty) ? () => showIncidentSheet(context, c, stop) : null,
              ),
              UwTileButton(
                icon: Icons.navigation_outlined,
                label: 'Google Maps',
                onPressed: stop.address.isEmpty && (stop.latitude == null || stop.longitude == null) ? null : () => _navigate(context),
              ),
            ],
          ),
        ],
        if (step == StopStep.confirmOperation && failed.isEmpty) ...[
          const SizedBox(height: UwSpace.sm),
          ActionButton(
            tone: stop.isPickup ? context.uw.pickup : context.uw.delivery,
            label: stop.isPickup ? 'Confirmar coleta' : 'Confirmar entrega',
            icon: Icons.check_rounded,
            onPressed: c.busy ? null : () => showOperationSheet(context, c, stop),
          ),
        ],
      ],
    );
  }
}
