import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/network/connection.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_finance_card.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_card.dart';
import 'package:motorista_union/modules/motorista/presentation/sync_banners.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Aba da jornada: a jornada atual, as paradas e a confirmação de cada equipamento.
/// O rodapé fixo fica só para iniciar e finalizar.
class JourneyTab extends StatelessWidget {
  const JourneyTab({super.key, required this.controller, this.leading = const []});
  final MotoristaController controller;

  /// Cabeçalho e avisos da estrutura principal.
  final List<Widget> leading;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([controller, controller.engine, controller.tracking]),
    builder: (context, _) {
      final c = controller;
      final journey = c.journey;
      final groups = journey == null ? const <StopGroup>[] : groupStops(journey.stops);
      final bar = journey == null ? null : _action(context, c, journey);
      final inset = MediaQuery.paddingOf(context).bottom;
      return Column(
        children: [
          Expanded(
            child: RefreshIndicator(
              onRefresh: c.refresh,
              child: ListView(
                key: const PageStorageKey('jornada'),
                physics: const AlwaysScrollableScrollPhysics(),
                padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.lg + (bar == null ? inset : 0)),
                children: [
                  ...leading,
                  SyncBanners(controller: c),
                  PermissionsBanner(controller: c),
                  if (journey == null)
                    _EmptyJourney(online: c.online, lastSync: c.lastSyncAt)
                  else ...[
                    JourneyHeader(controller: c, journey: journey),
                    const SizedBox(height: UwSpace.md),
                    for (final (index, group) in groups.indexed)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.md),
                        child: StopGroupCard(controller: c, journey: journey, group: group, index: index + 1),
                      ),
                    if (groups.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(UwSpace.xl),
                        child: Center(child: Text('Nenhuma operação nesta jornada.', style: TextStyle(color: context.uw.muted))),
                      ),
                    // Depois das paradas: o trabalho do dia vem primeiro.
                    if (journey.started)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.md),
                        child: JourneyFinanceCard(controller: c, journey: journey),
                      ),
                    if (journey.started && !canFinishJourney(journey.activeStops) && journey.activeStops.every((s) => s.driverDone || s.closed))
                      Text(
                        'A jornada pode ser finalizada quando as coletas forem recebidas na assistência.',
                        textAlign: TextAlign.center,
                        style: context.text.bodySmall?.copyWith(color: context.uw.muted),
                      ),
                  ],
                ],
              ),
            ),
          ),
          if (bar != null)
            Padding(
              padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.sm + inset),
              child: SizedBox(width: double.infinity, child: bar),
            ),
        ],
      );
    },
  );

  Widget? _action(BuildContext context, MotoristaController c, Journey journey) {
    if (!journey.started) {
      final phase = c.startPhase;
      return ActionButton(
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
    }
    if (!canFinishJourney(journey.activeStops)) return null;
    return ActionButton(
      label: 'Finalizar jornada',
      icon: Icons.flag_rounded,
      loading: c.busy,
      onPressed: () => showUwSheet<void>(context, builder: (_) => _FinishSheet(controller: c)),
    );
  }
}

/// Resumo compacto: veículo, situação, GPS, sincronização, números e andamento.
class JourneyHeader extends StatelessWidget {
  const JourneyHeader({super.key, required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  Widget build(BuildContext context) {
    final p = journey.progress;
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final startedAt = journey.startedAt;
    final openFor = journey.started && startedAt != null ? (journey.serverTime ?? DateTime.now()).difference(startedAt) : Duration.zero;
    final when = [
      if (journey.started) 'Iniciada ${openFor.inDays > 0 ? formatDateTime(startedAt) : formatHour(startedAt)}',
      if (journey.plannedStartAt != null) 'Previsto ${formatDateTime(journey.plannedStartAt)}',
    ].join(' · ');
    final name = journey.vehicleName.isEmpty ? 'Jornada atual' : journey.vehicleName;
    final sync = controller.syncState;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.local_shipping_outlined, color: context.scheme.primary),
                const SizedBox(width: UwSpace.sm),
                Expanded(
                  child: Text(
                    [name, journey.vehiclePlate].where((e) => e.isNotEmpty).join(' · '),
                    style: context.text.titleMedium,
                  ),
                ),
              ],
            ),
            const SizedBox(height: UwSpace.sm),
            Wrap(
              spacing: UwSpace.sm,
              runSpacing: UwSpace.xs,
              children: [
                StatusPill(
                  journeyStatusLabel(journey),
                  color: journey.startPending ? context.uw.warning : context.uw.success,
                  icon: journey.startPending ? Icons.schedule_rounded : Icons.play_circle_outline_rounded,
                ),
                if (journey.started) GpsBadge(state: controller.gpsState),
                if (controller.pendingCount > 0 || sync == SyncState.syncing)
                  StatusPill(
                    sync == SyncState.syncing ? 'Sincronizando' : '${controller.pendingCount} a enviar',
                    color: sync == SyncState.syncing ? context.scheme.primary : context.uw.warning,
                    icon: sync == SyncState.syncing ? Icons.sync_rounded : Icons.cloud_upload_outlined,
                  ),
              ],
            ),
            const SizedBox(height: UwSpace.md),
            UwEqualRow(
              children: [
                UwStatTile(
                  icon: Icons.location_on_outlined,
                  value: '${groupStops(journey.stops).length}',
                  label: 'Paradas',
                  color: context.uw.pickup,
                ),
                UwStatTile(icon: Icons.schedule_rounded, value: '${p.total - p.done}', label: 'Pendentes', color: context.uw.warning),
                UwStatTile(icon: Icons.check_circle_outline_rounded, value: '${p.done}', label: 'Concluídas', color: context.uw.success),
              ],
            ),
            const SizedBox(height: UwSpace.md),
            ClipRRect(
              borderRadius: BorderRadius.circular(99),
              child: LinearProgressIndicator(
                value: p.total == 0 ? 0 : p.done / p.total,
                minHeight: 6,
                backgroundColor: context.scheme.surfaceContainerHighest,
              ),
            ),
            const SizedBox(height: UwSpace.xs),
            Text('${p.done} de ${plural(journey.equipmentCount, 'equipamento concluído', 'equipamentos concluídos')}', style: muted),
            if (when.isNotEmpty) Text(when, style: muted),
            if (journey.originAddress.isNotEmpty && !journey.started) Text('Origem: ${journey.originAddress}', style: muted),
            if (openFor.inDays > 0) ...[
              const SizedBox(height: UwSpace.sm),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.history_toggle_off_rounded, size: 16, color: context.uw.warning),
                  const SizedBox(width: UwSpace.xs),
                  Expanded(
                    child: Text(
                      'Jornada aberta há ${formatDuration(openFor)}. Finalize quando terminar.',
                      style: context.text.bodySmall?.copyWith(color: context.uw.warning),
                    ),
                  ),
                ],
              ),
            ],
            if (journey.started && !controller.tracking.running && controller.tracking.error.isNotEmpty) ...[
              const SizedBox(height: UwSpace.sm),
              Text(controller.tracking.error, style: context.text.bodySmall?.copyWith(color: context.uw.danger)),
              TextButton(onPressed: controller.refresh, child: const Text('Tentar ligar o GPS')),
            ],
          ],
        ),
      ),
    );
  }
}

/// Situação do GPS; a falta de internet tem indicador próprio e não aparece aqui.
class GpsBadge extends StatelessWidget {
  const GpsBadge({super.key, required this.state});
  final GpsState state;

  @override
  Widget build(BuildContext context) {
    final (icon, color) = switch (state) {
      GpsState.active => (Icons.gps_fixed_rounded, context.uw.success),
      GpsState.weak => (Icons.gps_fixed_rounded, context.uw.warning),
      GpsState.locating => (Icons.gps_not_fixed_rounded, context.scheme.primary),
      GpsState.noSignal || GpsState.noPermission => (Icons.gps_off_rounded, context.uw.danger),
      GpsState.inactive => (Icons.gps_off_rounded, context.uw.muted),
    };
    return StatusPill(state.label, color: color, icon: icon);
  }
}

class _EmptyJourney extends StatelessWidget {
  const _EmptyJourney({required this.online, required this.lastSync});
  final bool online;
  final DateTime? lastSync;

  @override
  Widget build(BuildContext context) => Card(
    child: UwEmptyState(
      icon: Icons.inbox_outlined,
      title: 'Nenhuma jornada aberta para você.',
      message: [
        'Quando o escritório montar a sua jornada, ela aparece aqui.',
        if (!online && lastSync != null) 'Última atualização: ${formatDateTime(lastSync)}',
      ].join('\n'),
    ),
  );
}

class _FinishSheet extends StatefulWidget {
  const _FinishSheet({required this.controller});
  final MotoristaController controller;

  @override
  State<_FinishSheet> createState() => _FinishSheetState();
}

class _FinishSheetState extends State<_FinishSheet> {
  final _notes = TextEditingController();
  String _error = '';

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  Future<void> _finish() async {
    setState(() => _error = '');
    final error = await widget.controller.finishJourney(_notes.text);
    if (!mounted) return;
    if (error != null) return setState(() => _error = error);
    await Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) => UwSheetBody(
    title: 'Finalizar jornada?',
    footer: ListenableBuilder(
      listenable: widget.controller,
      builder: (_, _) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_error.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: UwSpace.sm),
              child: InfoBanner(icon: Icons.error_outline_rounded, color: context.uw.danger, text: _error),
            ),
          ActionButton(
            label: 'Finalizar jornada',
            icon: Icons.flag_rounded,
            loading: widget.controller.busy,
            loadingLabel: 'Finalizando...',
            onPressed: _finish,
          ),
        ],
      ),
    ),
    children: [
      const Text('O rastreamento será desligado e a jornada vai para o histórico.'),
      const SizedBox(height: UwSpace.md),
      UwTextField(label: 'Observações (opcional)', controller: _notes, maxLines: 3, maxLength: 500),
    ],
  );
}
