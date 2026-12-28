import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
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

/// Parada (endereço). Com um equipamento, o cartão traz o endereço junto dele; com vários no
/// mesmo endereço, o endereço aparece uma vez e cada equipamento mantém a própria confirmação.
class StopGroupCard extends StatelessWidget {
  const StopGroupCard({super.key, required this.controller, required this.journey, required this.group});
  final MotoristaController controller;
  final Journey journey;
  final StopGroup group;

  @override
  Widget build(BuildContext context) {
    final single = group.stops.length == 1;
    final done = group.stops.where((s) => s.closed || s.driverDone).length;
    final start = group.stops.map((s) => s.windowStart).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isBefore(a) ? b : a);
    final end = group.stops.map((s) => s.windowEnd).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isAfter(a) ? b : a);
    final meta = [
      if (!single) '$done de ${group.stops.length} concluídos',
      if (start != null) 'Janela ${formatHour(start)}${end == null ? '' : '–${formatHour(end)}'}',
    ].join(' · ');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!single) _Address(address: group.address, meta: meta),
            for (final (i, stop) in group.stops.indexed) ...[
              if (!single) const Divider(height: UwSpace.xl),
              EquipmentCard(
                key: ValueKey(stop.id),
                controller: controller,
                journey: journey,
                group: group,
                stop: stop,
                showAddress: single,
                meta: single && i == 0 ? meta : '',
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Address extends StatelessWidget {
  const _Address({required this.address, this.meta = ''});
  final String address;
  final String meta;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Padding(
        padding: const EdgeInsets.only(top: 2),
        child: Icon(Icons.location_on_outlined, size: 16, color: context.uw.muted),
      ),
      const SizedBox(width: UwSpace.sm),
      Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(address.isEmpty ? 'Endereço não informado' : address),
            if (meta.isNotEmpty) Text(meta, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
          ],
        ),
      ),
    ],
  );
}

/// Um equipamento (OS): identificação, situação, ações e a confirmação dele.
class EquipmentCard extends StatelessWidget {
  const EquipmentCard({
    super.key,
    required this.controller,
    required this.journey,
    required this.group,
    required this.stop,
    this.showAddress = true,
    this.meta = '',
  });
  final bool showAddress;
  final String meta;
  final MotoristaController controller;
  final Journey journey;
  final StopGroup group;
  final Stop stop;

  /// Como a operação terminou, para não sobrar dúvida nem um botão repetido.
  String get _outcome {
    if (!stop.driverDone && !stop.closed) return '';
    final at = stop.isPickup ? stop.collectedAt : stop.finishedAt;
    return [
      stop.isService
          ? 'Concluído'
          : stop.isPickup
          ? 'Coletado'
          : 'Entregue',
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
    final tone = switch (step) {
      StopStep.done || StopStep.awaitingReception => context.uw.success,
      StopStep.cancelled => context.uw.danger,
      _ when moving => context.uw.pickup,
      _ => context.uw.warning,
    };
    final status = stop.statusText(journeyStarted: journey.started);
    // No cartão, "aguardando coleta/entrega" é só "Pendente": o tipo está no marcador ao lado.
    final short = status == 'Aguardando coleta' || status == 'Aguardando entrega' ? 'Pendente' : status;
    final label = stop.pendingSync && step != StopStep.done ? '$short · aguardando envio' : short;
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final incidents = c.incidentsOf(stop.id);
    final open = incidents.where((i) => i.open).length;
    final failed = c.failedFor(stop.id);
    final outcome = _outcome;
    final toCollect = !stop.isPickup && stop.collectPayment && !stop.driverDone && !stop.closed;
    final hasTags = step == StopStep.notReleased || toCollect || open > 0 || stop.pendingSync;
    final equipment = [stop.equipment.type, stop.equipment.brand, stop.equipment.model].where((e) => e.isNotEmpty).join(' ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Wrap(
                spacing: UwSpace.sm,
                runSpacing: UwSpace.xs,
                children: [OperationTag(pickup: stop.isPickup, service: stop.isService),
                  if (stop.priorityLabel.isNotEmpty && !stop.driverDone && !stop.closed)
                    StatusPill(stop.priorityLabel, color: context.uw.warning),
                  StatusPill(label, color: tone)],
              ),
            ),
            const SizedBox(width: UwSpace.sm),
            Text(stop.orderLabel, style: context.text.labelLarge),
          ],
        ),
        const Divider(height: UwSpace.xl),
        _Field(Icons.person_outline_rounded, 'Cliente', stop.customerName),
        const SizedBox(height: UwSpace.xs),
        _Field(Icons.devices_other_rounded, 'Equipamento', equipment),
        if (showAddress) ...[const SizedBox(height: UwSpace.sm), _Address(address: stop.address, meta: meta)],
        if (stop.notes.isNotEmpty) ...[const SizedBox(height: UwSpace.sm), _Field(Icons.notes_rounded, 'Observações', stop.notes)],
        if (outcome.isNotEmpty) ...[const SizedBox(height: UwSpace.xs), Text(outcome, style: muted)],
        if (hasTags) ...[
          const SizedBox(height: UwSpace.sm),
          Wrap(
            spacing: UwSpace.sm,
            runSpacing: UwSpace.xs,
            children: [
              if (step == StopStep.notReleased)
                StatusPill('Não liberado para entrega', color: context.uw.warning, icon: Icons.lock_outline_rounded),
              if (toCollect) ...[
                StatusPill('Pagamento na entrega', color: context.uw.warning, icon: Icons.payments_outlined),
                if (stop.paymentAmount != null)
                  StatusPill('A receber ${formatMoney(stop.paymentAmount)}', color: context.uw.warning),
                if (stop.paymentSettled) StatusPill('OS já quitada', color: context.uw.success),
              ],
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
                // Confirmação feita sem o recebimento (versão anterior): reaproveita o que foi preenchido.
                if (needsPaymentInfo(stop, op))
                  TextButton(
                    onPressed: c.busy
                        ? null
                        : () async {
                            if (await c.reopenForPayment(stop, op) == null && context.mounted) {
                              await showOperationSheet(context, c, stop);
                            }
                          },
                    child: const Text('Informar pagamento'),
                  )
                else
                  TextButton(onPressed: () => c.retryFailed(op.id), child: const Text('Tentar de novo')),
                TextButton(onPressed: () => c.discardFailed(op.id), child: const Text('Descartar')),
              ],
            ),
          ),
        ],
        if (step != StopStep.cancelled) ...[
          const SizedBox(height: UwSpace.md),
          UwEqualRow(
            children: [
              UwTileButton(
                icon: Icons.photo_camera_outlined,
                label: 'Fotos',
                tooltip: 'Fotos e vídeos',
                onPressed: () => openStopMedia(context, c, stop),
              ),
              UwTileButton(
                icon: Icons.error_outline_rounded,
                label: 'Ocorrência',
                onPressed: journey.started && (!stop.closed || incidents.isNotEmpty) ? () => showIncidentSheet(context, c, stop) : null,
              ),
              UwTileButton(
                icon: Icons.map_outlined,
                label: 'Google Maps',
                onPressed: stop.address.isEmpty && (stop.latitude == null || stop.longitude == null) ? null : () => _navigate(context),
              ),
            ],
          ),
        ],
        if (step == StopStep.confirmOperation && failed.isEmpty) ...[
          const SizedBox(height: UwSpace.sm),
          ActionButton(
            tone: stop.isPickup ? context.uw.pickupFill : context.uw.deliveryFill,
            label: 'Confirmar ${stop.operationLabel.toLowerCase()}',
            onPressed: c.busy ? null : () => showOperationSheet(context, c, stop),
          ),
        ],
      ],
    );
  }
}

/// Ícone e rótulo sobre o valor, como no cartão da parada.
class _Field extends StatelessWidget {
  const _Field(this.icon, this.label, this.value);
  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 14, color: context.uw.muted),
            const SizedBox(width: UwSpace.xs),
            Flexible(child: Text(label, style: context.text.bodySmall?.copyWith(fontSize: 13, color: context.uw.muted))),
          ],
        ),
        Text(value.isEmpty ? 'Não informado' : value, style: context.text.titleSmall),
      ],
    ),
  );
}
