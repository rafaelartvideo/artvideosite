import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/presentation/sync_banners.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/history_detail.dart';
import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_page.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/modules/motorista/presentation/settings.dart';

/// Estrutura principal: a Home é a lista de jornadas; ajustes ficam na segunda aba.
class HomeShell extends StatefulWidget {
  const HomeShell({super.key, required this.controller});
  final MotoristaController controller;

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    widget.controller.loadHistory(reset: true);
    widget.controller.addListener(_openLinked);
    WidgetsBinding.instance.addPostFrameCallback((_) => _openLinked());
    WidgetsBinding.instance.addPostFrameCallback((_) => _checkPermissions());
  }

  @override
  void dispose() {
    widget.controller.removeListener(_openLinked);
    super.dispose();
  }

  /// Notificação tocada: abre a jornada indicada, sem empilhar a mesma tela duas vezes.
  void _openLinked() {
    final c = widget.controller;
    final shift = c.linkedShift;
    if (shift == null || !c.loaded || !mounted) return;
    c.linkedShift = null;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || c.journey?.id != shift) return;
      var current = '';
      Navigator.of(context).popUntil((route) {
        current = route.settings.name ?? '';
        return true;
      });
      if (current != journeyRouteName) openJourney(context, c);
    });
    WidgetsBinding.instance.scheduleFrame();
  }

  /// Depois do login: abre as permissões se falta algo essencial (inclusive revogado depois) ou,
  /// na primeira vez, se falta algo recomendado.
  Future<void> _checkPermissions() async {
    final c = widget.controller;
    await c.refreshPermissions();
    if (!mounted) return;
    final key = 'permissions_seen_${c.userId}';
    final report = c.permissionReport;
    if (report.canStart && (report.complete || await c.local.read(key) != null)) return;
    if (!mounted) return;
    await openPermissions(context, c);
    await c.local.write(key, {'seen': true});
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final updates = AppScope.of(context).updates;
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: ListenableBuilder(
          listenable: c,
          builder: (_, _) => c.loaded
              ? IndexedStack(index: _tab, children: [JourneysTab(controller: c), SettingsTab(controller: c)])
              : const Center(child: CircularProgressIndicator()),
        ),
      ),
      bottomNavigationBar: ListenableBuilder(
        listenable: Listenable.merge([c, updates]),
        builder: (_, _) => NavigationBar(
          selectedIndex: _tab,
          onDestinationSelected: (i) => setState(() => _tab = i),
          destinations: [
            const NavigationDestination(icon: Icon(Icons.route_outlined), selectedIcon: Icon(Icons.route_rounded), label: 'Jornadas'),
            NavigationDestination(
              icon: Badge(
                isLabelVisible: c.failedOps.isNotEmpty || updates.hasUpdate,
                child: const Icon(Icons.tune_outlined),
              ),
              selectedIcon: const Icon(Icons.tune_rounded),
              label: 'Ajustes',
            ),
          ],
        ),
      ),
    );
  }
}

class JourneysTab extends StatelessWidget {
  const JourneysTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([controller, controller.engine, controller.tracking]),
    builder: (context, _) {
      final c = controller;
      final journey = c.journey;
      return RefreshIndicator(
        onRefresh: () async {
          await c.refresh();
          await c.loadHistory(reset: true);
        },
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
          children: [
            _Header(controller: c),
            const SizedBox(height: 12),
            SyncBanners(controller: c),
            PermissionsBanner(controller: c),
            ListenableBuilder(
              listenable: AppScope.of(context).updates,
              builder: (context, _) {
                final updates = AppScope.of(context).updates;
                if (!updates.hasUpdate) return const SizedBox.shrink();
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: InfoBanner(
                    icon: Icons.system_update_rounded,
                    color: context.scheme.primary,
                    text: 'Nova versão ${updates.available!.version} disponível. Veja em Ajustes › Sobre o aplicativo.',
                  ),
                );
              },
            ),
            Text('Jornada atual', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            if (journey == null)
              _EmptyJourney(online: c.online, lastSync: c.lastSyncAt)
            else
              JourneyCard(
                journey: journey,
                gps: c.gpsState,
                onOpen: () => openJourney(context, c),
              ),
            const SizedBox(height: 24),
            Text('Jornadas encerradas', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            if (c.history.isEmpty && !c.historyLoading)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: Center(child: Text('Nenhuma jornada encerrada.', style: TextStyle(color: context.uw.muted))),
              ),
            for (final row in c.history)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: _HistoryCard(controller: c, row: row),
              ),
            if (c.historyLoading) const Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator(strokeWidth: 2))),
            if (!c.historyLoading && c.history.length < c.historyTotal)
              OutlinedButton(onPressed: c.loadHistory, child: const Text('Carregar mais')),
          ],
        ),
      );
    },
  );
}

class _Header extends StatelessWidget {
  const _Header({required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) => Row(
        children: [
          OrganizationAvatar(
            organizationId: session.access?.organizationId ?? '',
            name: session.organizationName,
            size: 40,
            compact: true,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Olá, ${session.employeeName.split(' ').first}',
                  style: context.text.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                ),
                Text(
                  session.organizationName,
                  style: TextStyle(color: context.uw.muted, fontSize: 12),
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          // Quem tem outros módulos volta ao seletor daqui.
          if (session.modules.length > 1 && Navigator.of(context).canPop())
            IconButton(
              tooltip: 'Módulos',
              icon: const Icon(Icons.apps_rounded),
              onPressed: () => Navigator.of(context).popUntil((route) => route.isFirst),
            ),
          const OrganizationSwitcher(),
          _ConnectionDot(online: controller.online),
        ],
      ),
    );
  }
}

class _ConnectionDot extends StatelessWidget {
  const _ConnectionDot({required this.online});
  final bool online;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: online ? 'Conectado' : 'Sem internet',
    child: Padding(
      padding: const EdgeInsets.all(8),
      child: Icon(online ? Icons.cloud_done_outlined : Icons.cloud_off_rounded, size: 20, color: online ? context.uw.success : context.uw.warning),
    ),
  );
}

class _EmptyJourney extends StatelessWidget {
  const _EmptyJourney({required this.online, required this.lastSync});
  final bool online;
  final DateTime? lastSync;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        children: [
          Icon(Icons.inbox_outlined, size: 36, color: context.uw.muted),
          const SizedBox(height: 8),
          const Text('Nenhuma jornada aberta para você.', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(
            'Quando o escritório montar a sua jornada, ela aparece aqui.',
            textAlign: TextAlign.center,
            style: TextStyle(color: context.uw.muted, fontSize: 13),
          ),
          if (!online && lastSync != null) ...[
            const SizedBox(height: 8),
            Text('Última atualização: ${formatDateTime(lastSync)}', style: TextStyle(color: context.uw.muted, fontSize: 12)),
          ],
        ],
      ),
    ),
  );
}

/// Resumo da jornada: situação, paradas, equipamentos, andamento e horários.
class JourneyCard extends StatelessWidget {
  const JourneyCard({super.key, required this.journey, required this.gps, required this.onOpen});
  final Journey journey;
  final GpsState gps;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final p = journey.progress;
    final groups = groupStops(journey.stops);
    final pending = journey.stops.any((s) => s.pendingSync);
    final value = p.total == 0 ? 0.0 : p.done / p.total;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onOpen,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      [journey.vehicleName, journey.vehiclePlate].where((e) => e.isNotEmpty).join(' · ').ifEmpty('Jornada'),
                      style: context.text.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  StatusPill(
                    journeyStatusLabel(journey),
                    color: journey.startPending ? context.uw.warning : context.uw.success,
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  _Metric(icon: Icons.place_outlined, text: plural(groups.length, 'parada', 'paradas')),
                  const SizedBox(width: 16),
                  Flexible(
                    child: _Metric(icon: Icons.devices_other_rounded, text: plural(journey.equipmentCount, 'equipamento', 'equipamentos')),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              ClipRRect(
                borderRadius: BorderRadius.circular(99),
                child: LinearProgressIndicator(value: value, minHeight: 8, backgroundColor: context.scheme.surfaceContainerHighest),
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Text('${p.done} de ${p.total} concluídos', style: context.text.bodySmall?.copyWith(fontWeight: FontWeight.w600)),
                  const Spacer(),
                  SyncChip(pending: pending),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                journey.started
                    ? 'Iniciada ${formatHour(journey.startedAt)}'
                    : 'Previsto ${formatDateTime(journey.plannedStartAt)}',
                style: TextStyle(color: context.uw.muted, fontSize: 12),
              ),
              if (journey.started) Padding(padding: const EdgeInsets.only(top: 6), child: GpsBadge(state: gps)),
              const SizedBox(height: 10),
              ActionButton(
                onPressed: onOpen,
                icon: Icons.arrow_forward_rounded,
                label: journey.started ? 'Continuar jornada' : 'Abrir jornada',
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(icon, size: 16, color: context.uw.muted),
      const SizedBox(width: 4),
      Flexible(
        child: Text(text, style: context.text.bodySmall?.copyWith(fontWeight: FontWeight.w600), overflow: TextOverflow.ellipsis),
      ),
    ],
  );
}

class _HistoryCard extends StatelessWidget {
  const _HistoryCard({required this.controller, required this.row});
  final MotoristaController controller;
  final Json row;

  @override
  Widget build(BuildContext context) {
    final cancelled = str(row['cancel_reason']).isNotEmpty;
    final started = parseDate(row['started_at']);
    final ended = parseDate(row['ended_at']);
    final km = toDouble(row['gps_distance_km']);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => HistoryDetailPage(controller: controller, shiftId: str(row['id']))),
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      [str(row['vehicle_name']), str(row['plate'])].where((e) => e.isNotEmpty).join(' · ').ifEmpty('Jornada'),
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      cancelled
                          ? 'Cancelada · ${formatDateTime(ended)}'
                          : '${formatDateTime(started)} – ${formatHour(ended)}'
                                '${started != null && ended != null ? ' · ${formatDuration(ended.difference(started))}' : ''}',
                      style: TextStyle(color: context.uw.muted, fontSize: 12),
                    ),
                  ],
                ),
              ),
              if (km != null && !cancelled) Text('${km.toStringAsFixed(1).replaceAll('.', ',')} km', style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(width: 4),
              const Icon(Icons.chevron_right_rounded),
            ],
          ),
        ),
      ),
    );
  }
}

extension on String {
  String ifEmpty(String fallback) => isEmpty ? fallback : this;
}
