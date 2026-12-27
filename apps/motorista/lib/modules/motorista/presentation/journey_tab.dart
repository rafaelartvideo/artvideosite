import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/presentation/expenses.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_card.dart';
import 'package:motorista_union/modules/motorista/presentation/sync_banners.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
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

/// Situação, GPS, paradas, andamento, horários e despesas.
class JourneyHeader extends StatelessWidget {
  const JourneyHeader({super.key, required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  Widget build(BuildContext context) {
    final p = journey.progress;
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final planned = journey.plannedStartAt == null ? null : 'Previsto ${formatDateTime(journey.plannedStartAt)}';
    final startedAt = journey.startedAt;
    final openFor = journey.started && startedAt != null ? (journey.serverTime ?? DateTime.now()).difference(startedAt) : Duration.zero;
    final started = !journey.started
        ? null
        : 'Iniciada ${openFor.inDays > 0 ? formatDateTime(startedAt) : formatHour(startedAt)}';
    final title = [journey.vehicleName, journey.vehiclePlate].where((e) => e.isNotEmpty).join(' · ');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(title.isEmpty ? 'Jornada atual' : title, style: context.text.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: UwSpace.sm),
            Wrap(
              spacing: UwSpace.sm,
              runSpacing: UwSpace.xs,
              children: [
                StatusPill(journeyStatusLabel(journey), color: journey.startPending ? context.uw.warning : context.uw.success),
                if (journey.started) GpsBadge(state: controller.gpsState),
              ],
            ),
            const SizedBox(height: UwSpace.md),
            Text(
              '${plural(groupStops(journey.stops).length, 'parada', 'paradas')} · ${plural(journey.equipmentCount, 'equipamento', 'equipamentos')}',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: UwSpace.sm),
            ClipRRect(
              borderRadius: BorderRadius.circular(99),
              child: LinearProgressIndicator(
                value: p.total == 0 ? 0 : p.done / p.total,
                minHeight: 8,
                backgroundColor: context.scheme.surfaceContainerHighest,
              ),
            ),
            const SizedBox(height: UwSpace.xs),
            Text('${p.done} de ${p.total} concluídos', style: muted),
            Text([?planned, ?started].join(' · '), style: muted),
            if (journey.originAddress.isNotEmpty && !journey.started) Text('Origem: ${journey.originAddress}', style: muted),
            if (openFor.inDays > 0) ...[
              const SizedBox(height: UwSpace.sm),
              InfoBanner(
                icon: Icons.history_toggle_off_rounded,
                text: 'Jornada aberta há ${formatDuration(openFor)}. Finalize quando terminar, para o histórico ficar correto.',
              ),
            ],
            if (journey.started && !controller.tracking.running && controller.tracking.error.isNotEmpty) ...[
              const SizedBox(height: UwSpace.sm),
              Text(controller.tracking.error, style: context.text.bodySmall?.copyWith(color: context.uw.danger)),
              TextButton(onPressed: controller.refresh, child: const Text('Tentar ligar o GPS')),
            ],
            if (journey.started) ...[
              const SizedBox(height: UwSpace.md),
              ActionButton(
                style: ActionStyle.outlined,
                label: 'Despesas da jornada',
                icon: Icons.receipt_long_outlined,
                onPressed: () => showExpenses(context, controller, journey),
              ),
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
          Flexible(child: Text(state.label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w700))),
        ],
      ),
    );
  }
}

class _EmptyJourney extends StatelessWidget {
  const _EmptyJourney({required this.online, required this.lastSync});
  final bool online;
  final DateTime? lastSync;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(UwSpace.xl),
      child: Column(
        children: [
          Icon(Icons.inbox_outlined, size: 36, color: context.uw.muted),
          const SizedBox(height: UwSpace.sm),
          const Text('Nenhuma jornada aberta para você.', style: TextStyle(fontWeight: FontWeight.w700), textAlign: TextAlign.center),
          const SizedBox(height: UwSpace.xs),
          Text(
            'Quando o escritório montar a sua jornada, ela aparece aqui.',
            textAlign: TextAlign.center,
            style: context.text.bodySmall?.copyWith(color: context.uw.muted),
          ),
          if (!online && lastSync != null) ...[
            const SizedBox(height: UwSpace.sm),
            Text('Última atualização: ${formatDateTime(lastSync)}', style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
          ],
        ],
      ),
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
