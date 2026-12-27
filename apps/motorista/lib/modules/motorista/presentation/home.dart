import 'package:flutter_map/flutter_map.dart' show TileProvider;
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/presentation/history_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/map_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/profile_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/settings.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';
import 'package:motorista_union/shared/widgets/floating_nav.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Estrutura principal: Jornada, Mapa, Histórico e Perfil, com o menu flutuante.
class HomeShell extends StatefulWidget {
  const HomeShell({super.key, required this.controller, this.tileProvider});
  final MotoristaController controller;

  /// Trocado só em testes e prévias, para o mapa não buscar imagens na internet.
  final TileProvider? tileProvider;

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tab = 0;
  // Cada aba só é montada quando aberta pela primeira vez e depois mantém o estado.
  final Set<int> _visited = {0};
  final NavCollapse _nav = NavCollapse();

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

  void _select(int tab) => setState(() {
    _tab = tab;
    _visited.add(tab);
    _nav.reset();
  });

  /// Notificação tocada: volta para a jornada indicada. Um formulário aberto não é descartado.
  void _openLinked() {
    final c = widget.controller;
    final shift = c.linkedShift;
    if (shift == null || !c.loaded || !mounted) return;
    c.linkedShift = null;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || c.journey?.id != shift) return;
      final home = ModalRoute.of(context);
      Navigator.of(context).popUntil((route) => route == home || route is PopupRoute || route.isFirst);
      _select(0);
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

  bool _onScroll(ScrollUpdateNotification n) {
    if (n.depth == 0 && n.metrics.axis == Axis.vertical && _nav.scroll(n.scrollDelta ?? 0, n.metrics.pixels)) {
      setState(() {});
    }
    return false;
  }

  Widget _page(int i) => switch (i) {
    0 => JourneyTab(controller: widget.controller, leading: const [_UpdateBanner()]),
    1 => MapTab(controller: widget.controller, tileProvider: widget.tileProvider),
    2 => HistoryTab(controller: widget.controller),
    _ => ProfileTab(controller: widget.controller),
  };

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return Scaffold(
      extendBody: true,
      body: MessageListener(
        source: c,
        child: SafeArea(
          bottom: false,
          child: ListenableBuilder(
            listenable: c,
            builder: (_, _) => c.loaded
                ? Column(
                    children: [
                      _Header(controller: c),
                      Expanded(
                        child: NotificationListener<ScrollUpdateNotification>(
                          onNotification: _onScroll,
                          child: IndexedStack(
                            index: _tab,
                            children: [for (var i = 0; i < 4; i++) _visited.contains(i) ? _page(i) : const SizedBox.shrink()],
                          ),
                        ),
                      ),
                    ],
                  )
                : const Center(child: CircularProgressIndicator()),
          ),
        ),
      ),
      bottomNavigationBar: FloatingNavBar(
        index: _tab,
        collapsed: _nav.collapsed,
        onSelected: _select,
        items: const [
          (icon: Icons.route_outlined, selectedIcon: Icons.route_rounded, label: 'Jornada', badge: false),
          (icon: Icons.map_outlined, selectedIcon: Icons.map_rounded, label: 'Mapa', badge: false),
          (icon: Icons.history_outlined, selectedIcon: Icons.history_rounded, label: 'Histórico', badge: false),
          (icon: Icons.person_outline_rounded, selectedIcon: Icons.person_rounded, label: 'Perfil', badge: false),
        ],
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final session = app.session;
    return ListenableBuilder(
      listenable: Listenable.merge([session, app.updates, controller.engine]),
      builder: (context, _) => Padding(
        padding: const EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.sm, 0),
        child: Row(
          children: [
            OrganizationAvatar(
              organizationId: session.access?.organizationId ?? '',
              name: session.organizationName,
              size: 40,
              compact: true,
            ),
            const SizedBox(width: UwSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Olá, ${session.employeeName.split(' ').first}',
                    style: context.text.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    session.organizationName,
                    style: context.text.bodySmall?.copyWith(color: context.uw.muted),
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
            IconButton(
              tooltip: 'Ajustes',
              icon: Badge(
                isLabelVisible: controller.failedOps.isNotEmpty || app.updates.hasUpdate,
                child: const Icon(Icons.settings_outlined),
              ),
              onPressed: () => openSettings(context, controller),
            ),
          ],
        ),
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
      padding: const EdgeInsets.all(UwSpace.sm),
      child: Icon(
        online ? Icons.cloud_done_outlined : Icons.cloud_off_rounded,
        size: 20,
        color: online ? context.uw.success : context.uw.warning,
      ),
    ),
  );
}

class _UpdateBanner extends StatelessWidget {
  const _UpdateBanner();

  @override
  Widget build(BuildContext context) {
    final updates = AppScope.of(context).updates;
    return ListenableBuilder(
      listenable: updates,
      builder: (context, _) => !updates.hasUpdate
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsets.only(bottom: UwSpace.sm),
              child: InfoBanner(
                icon: Icons.system_update_rounded,
                color: context.scheme.primary,
                text: 'Nova versão ${updates.available!.version} disponível. Veja em Ajustes › Sobre o aplicativo.',
              ),
            ),
    );
  }
}
