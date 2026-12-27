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
    final started = journey.started;
    final toMove = group.stops.where((s) => canStartDisplacement(s, journeyStarted: started)).toList();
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
            if ((group.address.isNotEmpty || point != null) && !complete) ...[
              const SizedBox(height: UwSpace.sm),
              ActionButton(
                style: ActionStyle.outlined,
                label: 'Navegar no Google Maps',
                icon: Icons.navigation_rounded,
                onPressed: () {
                  // Sem etapa própria: abrir a rota já registra a saída para o endereço.
                  if (toMove.isNotEmpty) unawaited(_move(c, toMove));
                  openMaps(context, group.address, latitude: point?.latitude, longitude: point?.longitude);
                },
              ),
            ],
            for (final stop in group.stops) ...[
              const Divider(height: UwSpace.xl),
              EquipmentCard(controller: c, journey: journey, stop: stop),
            ],
          ],
        ),
      ),
    );
  }
}

/// Um equipamento (OS): situação, evidências, ocorrências e a confirmação dele.
class EquipmentCard extends StatelessWidget {
  const EquipmentCard({super.key, required this.controller, required this.journey, required this.stop});
  final MotoristaController controller;
  final Journey journey;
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

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final step = stepFor(stop, journeyStarted: journey.started);
    final tone = switch (step) {
      StopStep.done || StopStep.awaitingReception => context.uw.success,
      StopStep.notReleased => context.uw.warning,
      StopStep.cancelled => context.uw.danger,
      _ => context.scheme.primary,
    };
    final status = stop.statusText(journeyStarted: journey.started);
    final label = stop.pendingSync && step != StopStep.done ? '$status · aguardando envio' : status;
    final file = c.labelFile(stop);
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final incidents = c.incidentsOf(stop.id);
    final open = incidents.where((i) => i.open).length;
    final failed = c.failedFor(stop.id);
    final outcome = _outcome;
    final color = stop.isPickup ? context.uw.pickup : context.uw.delivery;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            LabelThumb(file: file, size: 56, title: stop.orderLabel),
            if (file != null) const SizedBox(width: UwSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: UwSpace.sm,
                    runSpacing: UwSpace.xs,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      OperationTag(pickup: stop.isPickup),
                      Text(stop.orderLabel, style: const TextStyle(fontWeight: FontWeight.w800)),
                    ],
                  ),
                  const SizedBox(height: UwSpace.xs),
                  Text(stop.equipment.label),
                  if (stop.customerName.isNotEmpty) Text(stop.customerName, style: muted),
                  if (stop.notes.isNotEmpty) Text('Obs.: ${stop.notes}', style: muted),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: UwSpace.sm),
        Wrap(
          spacing: UwSpace.sm,
          runSpacing: UwSpace.xs,
          children: [
            StatusPill(label, color: tone),
            if (step == StopStep.notReleased) StatusPill('Não liberado para entrega', color: context.uw.warning),
            if (stop.collectPayment && step == StopStep.confirmOperation)
              StatusPill('Pagamento no ato', color: context.uw.warning),
            if (open > 0) StatusPill(plural(open, 'ocorrência aberta', 'ocorrências abertas'), color: context.uw.warning),
            if (stop.pendingSync) const SyncChip(pending: true),
          ],
        ),
        if (outcome.isNotEmpty) ...[const SizedBox(height: UwSpace.xs), Text(outcome, style: muted)],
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
          Row(
            children: [
              Expanded(
                child: Tooltip(
                  message: 'Fotos e vídeos',
                  child: ActionButton(
                    style: ActionStyle.outlined,
                    label: 'Fotos',
                    icon: Icons.photo_library_outlined,
                    onPressed: () => openStopMedia(context, c, stop),
                  ),
                ),
              ),
              if (journey.started && (!stop.closed || incidents.isNotEmpty)) ...[
                const SizedBox(width: UwSpace.sm),
                Expanded(
                  child: ActionButton(
                    style: ActionStyle.outlined,
                    label: 'Ocorrência',
                    icon: Icons.report_problem_outlined,
                    onPressed: () => showIncidentSheet(context, c, stop),
                  ),
                ),
              ],
            ],
          ),
        ],
        if (step == StopStep.confirmOperation && failed.isEmpty) ...[
          const SizedBox(height: UwSpace.sm),
          ActionButton(
            tone: color,
            label: stop.isPickup ? 'Confirmar coleta' : 'Confirmar entrega',
            icon: Icons.check_rounded,
            onPressed: c.busy ? null : () => showOperationSheet(context, c, stop),
          ),
        ],
      ],
    );
  }
}
