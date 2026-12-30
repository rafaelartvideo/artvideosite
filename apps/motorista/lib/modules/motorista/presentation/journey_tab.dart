import 'dart:async';

import 'package:flutter_map/flutter_map.dart' show TileProvider;
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/network/connection.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_finance_sheet.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_route_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_card.dart';
import 'package:motorista_union/modules/motorista/presentation/sync_banners.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';
import 'package:motorista_union/shared/widgets/uw_motion.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Aba da jornada: a jornada atual, as paradas e a confirmação de cada equipamento.
/// O rodapé fixo fica só para iniciar e finalizar.
class JourneyTab extends StatelessWidget {
  const JourneyTab({super.key, required this.controller, this.leading = const [], this.tileProvider});
  final MotoristaController controller;

  /// Trocado só em testes e prévias (mapa da rota).
  final TileProvider? tileProvider;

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
                  StatusChips(controller: c),
                  const SizedBox(height: UwSpace.md),
                  ...leading,
                  SyncBanners(controller: c),
                  PermissionsBanner(controller: c),
                  if (journey == null)
                    _EmptyJourney(online: c.online, lastSync: c.lastSyncAt)
                  else ...[
                    JourneyStats(journey: journey),
                    const SizedBox(height: UwSpace.md),
                    JourneyCard(controller: c, journey: journey, tileProvider: tileProvider),
                    const SizedBox(height: UwSpace.lg),
                    Row(
                      children: [
                        Expanded(
                          child: Semantics(header: true, child: Text('Paradas da jornada', style: context.text.titleSmall)),
                        ),
                        Text(plural(groups.length, 'parada', 'paradas'), style: context.text.bodySmall?.copyWith(fontSize: 13)),
                      ],
                    ),
                    const SizedBox(height: UwSpace.md),
                    for (final group in groups)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.md),
                        child: StopGroupCard(key: ValueKey(group.key), controller: c, journey: journey, group: group),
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

/// GPS e conexão, lado a lado: são coisas diferentes e cada uma diz a sua.
class StatusChips extends StatelessWidget {
  const StatusChips({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final (icon, color, label) = switch (c.syncState) {
      SyncState.noInternet => (Icons.wifi_off_rounded, context.uw.warning, 'Offline'),
      SyncState.failure => (Icons.sync_problem_rounded, context.uw.danger, 'Falha de comunicação'),
      SyncState.syncing => (Icons.sync_rounded, context.scheme.primary, 'Sincronizando'),
      SyncState.pending => (Icons.cloud_upload_outlined, context.uw.warning, '${c.pendingCount} a enviar'),
      SyncState.synced => (Icons.wifi_rounded, context.uw.success, 'Online'),
    };
    return Wrap(
      spacing: UwSpace.sm,
      runSpacing: UwSpace.xs,
      children: [
        GpsBadge(state: c.gpsState),
        Tooltip(
          message: 'Sincronizar agora',
          child: InkWell(
            onTap: c.retrySync,
            borderRadius: BorderRadius.circular(99),
            child: StatusPill(label, color: color, icon: icon),
          ),
        ),
      ],
    );
  }
}

/// Paradas, pendentes e concluídos da jornada.
class JourneyStats extends StatelessWidget {
  const JourneyStats({super.key, required this.journey});
  final Journey journey;

  @override
  Widget build(BuildContext context) {
    final p = journey.progress;
    return UwEqualRow(
      children: [
        UwStatTile(
          value: '${groupStops(journey.stops).length}',
          label: 'Paradas',
          color: context.uw.pickup,
        ),
        UwStatTile(value: '${p.total - p.done}', label: 'Pendentes', color: context.uw.warning),
        UwStatTile(value: '${p.done}', label: 'Concluídos', color: context.uw.success),
      ],
    );
  }
}

/// Cartão principal: situação, veículo, tempo aberto, financeiro e rota.
class JourneyCard extends StatelessWidget {
  const JourneyCard({super.key, required this.controller, required this.journey, this.tileProvider});
  final MotoristaController controller;
  final Journey journey;
  final TileProvider? tileProvider;

  @override
  Widget build(BuildContext context) {
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    final started = journey.started;
    final startedAt = journey.startedAt?.toLocal();
    final p = journey.progress;
    final title = !started
        ? journeyStatusLabel(journey)
        : p.total > 0 && p.done == p.total
        ? 'Operações concluídas'
        : 'Jornada em andamento';
    final plate = journey.vehiclePlate.isNotEmpty ? journey.vehiclePlate : journey.vehicleName;
    final now = DateTime.now();
    final today = startedAt != null && DateUtils.isSameDay(startedAt, now);
    final since = !started || startedAt == null ? '' : 'Iniciada ${today ? 'às ${formatHour(startedAt)}' : formatDateTime(startedAt)}';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(child: Text(title, style: context.text.titleSmall)),
                const SizedBox(width: UwSpace.sm),
                OutlinedButton(
                  onPressed: () => showJourneyFinance(context, controller, journey),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(48, 40),
                    padding: const EdgeInsets.symmetric(horizontal: UwSpace.md),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [Icon(Icons.account_balance_wallet_outlined, size: 16), SizedBox(width: UwSpace.xs), Text('Financeiro')],
                  ),
                ),
              ],
            ),
            const SizedBox(height: UwSpace.md),
            _Line(
              icon: Icon(Icons.directions_car_outlined, size: 16, color: context.uw.muted),
              label: plate.isEmpty ? 'Veículo não informado' : plate,
              value: since,
            ),
            if (started && startedAt != null) ...[
              const SizedBox(height: UwSpace.sm),
              ElapsedLine(startedAt: startedAt, vehicle: journey.vehiclePlate.isEmpty ? '' : journey.vehicleName),
            ],
            if (!started && journey.originAddress.isNotEmpty) ...[
              const SizedBox(height: UwSpace.sm),
              Text('Origem: ${journey.originAddress}', style: muted),
            ],
            if (journey.started && !controller.tracking.running && controller.tracking.error.isNotEmpty) ...[
              const SizedBox(height: UwSpace.sm),
              Text(controller.tracking.error, style: context.text.bodySmall?.copyWith(color: context.uw.danger)),
              if (controller.tracking.transferRequired)
                TextButton(
                  onPressed: controller.busy ? null : () async {
                    final confirmed = await showDialog<bool>(
                      context: context,
                      builder: (dialogContext) => AlertDialog(
                        title: const Text('Transferir GPS para este aparelho?'),
                        content: const Text('O outro celular deixará de enviar a localização desta jornada. Confirme apenas se este é o aparelho que está com o motorista.'),
                        actions: [
                          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancelar')),
                          FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Transferir GPS')),
                        ],
                      ),
                    );
                    if (confirmed == true && context.mounted) await controller.transferGpsHere();
                  },
                  child: const Text('Transferir GPS para este aparelho'),
                )
              else
                TextButton(onPressed: controller.refresh, child: const Text('Tentar ligar o GPS')),
            ],
            const SizedBox(height: UwSpace.md),
            FilledButton(
              onPressed: journey.activeStops.isEmpty ? null : () => openJourneyRoute(context, controller, tileProvider: tileProvider),
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(48),
                backgroundColor: context.uw.routeFill,
                foregroundColor: Colors.white,
              ),
              child: const Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.route_outlined, size: 18),
                  SizedBox(width: UwSpace.sm),
                  Flexible(child: Text('Rota da jornada', overflow: TextOverflow.ellipsis)),
                  SizedBox(width: UwSpace.sm),
                  Icon(Icons.chevron_right_rounded, size: 20),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Ícone, texto em destaque e, à direita, a informação complementar.
class _Line extends StatelessWidget {
  const _Line({required this.icon, required this.label, required this.value, this.color});
  final Widget icon;
  final String label;
  final String value;
  final Color? color;

  @override
  Widget build(BuildContext context) => MergeSemantics(
    // Com fonte grande em tela estreita, o complemento desce em vez de estourar.
    child: SizedBox(
      width: double.infinity,
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: UwSpace.sm,
        runSpacing: UwSpace.xs,
        children: [
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              icon,
              const SizedBox(width: UwSpace.sm),
              Flexible(child: Text(label, style: context.text.titleSmall?.copyWith(color: color))),
            ],
          ),
          if (value.isNotEmpty) Text(value, style: context.text.bodySmall?.copyWith(fontSize: 13)),
        ],
      ),
    ),
  );
}

/// Há quanto tempo a jornada está aberta; atualiza sozinho.
class ElapsedLine extends StatefulWidget {
  const ElapsedLine({super.key, required this.startedAt, required this.vehicle});
  final DateTime startedAt;
  final String vehicle;

  @override
  State<ElapsedLine> createState() => _ElapsedLineState();
}

class _ElapsedLineState extends State<ElapsedLine> {
  Timer? _minute;

  @override
  void initState() {
    super.initState();
    _minute = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _minute?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => _Line(
    icon: UwClockIcon(color: context.uw.success),
    label: formatElapsed(DateTime.now().difference(widget.startedAt)),
    value: widget.vehicle,
    color: context.uw.success,
  );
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
    final pulse = state == GpsState.active || state == GpsState.locating;
    return StatusPill(
      state.label,
      color: color,
      icon: pulse ? null : icon,
      leading: pulse ? UwPulseIcon(icon: icon, color: color, fast: state == GpsState.locating) : null,
    );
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

