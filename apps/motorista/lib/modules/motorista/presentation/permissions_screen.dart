import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

Future<void> openPermissions(BuildContext context, MotoristaController controller) => Navigator.of(context).push(
  MaterialPageRoute<void>(fullscreenDialog: true, builder: (_) => PermissionsScreen(controller: controller)),
);

/// Aviso compacto para telas de trabalho: a configuração acontece só na tela central.
class PermissionsBanner extends StatelessWidget {
  const PermissionsBanner({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final report = controller.permissionReport;
    if (report.complete) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InfoBanner(
        icon: Icons.shield_outlined,
        color: report.canStart ? context.uw.warning : context.uw.danger,
        text: report.guidance.first,
        action: TextButton(
          style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 36)),
          onPressed: () => openPermissions(context, controller),
          child: const Text('Configurar permissões'),
        ),
      ),
    );
  }
}

class _Item {
  const _Item({
    required this.id,
    required this.icon,
    required this.name,
    required this.description,
    required this.granted,
    required this.essential,
    required this.actionLabel,
    required this.request,
    this.explain,
    this.visible = true,
  });
  final String id;
  final IconData icon;
  final String name;
  final String description;
  final bool granted;
  final bool essential;
  final String actionLabel;
  final Future<bool> Function() request;

  /// Explicação mostrada antes do pedido nativo, quando ele sozinho não é claro.
  final String? explain;
  final bool visible;
}

/// Todas as permissões do aplicativo em um só lugar. Um pedido por vez, sempre explicado; o que
/// já foi concedido não é pedido de novo e o estado é revisto ao voltar das configurações.
class PermissionsScreen extends StatefulWidget {
  const PermissionsScreen({super.key, required this.controller});
  final MotoristaController controller;

  @override
  State<PermissionsScreen> createState() => _PermissionsScreenState();
}

class _PermissionsScreenState extends State<PermissionsScreen> with WidgetsBindingObserver {
  final Set<String> _blocked = {};
  String _busy = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.controller.refreshPermissions();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) widget.controller.refreshPermissions();
  }

  List<_Item> _items(PermissionReport r) {
    final p = widget.controller.permissions;
    return [
      _Item(
        id: 'gps',
        icon: Icons.location_searching_rounded,
        name: 'GPS do aparelho',
        description: 'A localização precisa estar ligada para iniciar e acompanhar a jornada.',
        granted: r.serviceEnabled,
        essential: true,
        actionLabel: 'Ligar o GPS',
        request: () async {
          await p.openLocationSettings();
          return false;
        },
      ),
      _Item(
        id: 'location',
        icon: Icons.my_location_rounded,
        name: 'Localização precisa',
        description: 'Usada somente durante a jornada, para registrar a rota e as confirmações.',
        granted: r.location && r.precise,
        essential: true,
        actionLabel: r.location ? 'Ativar localização precisa' : 'Permitir localização',
        request: p.requestLocation,
      ),
      _Item(
        id: 'background',
        icon: Icons.share_location_rounded,
        name: 'Localização o tempo todo',
        description: 'Mantém o GPS da jornada com a tela bloqueada ou usando outros aplicativos.',
        granted: r.background,
        essential: false,
        actionLabel: 'Permitir o tempo todo',
        request: p.requestBackground,
        explain: 'Na próxima tela, escolha "Permitir o tempo todo". Fora de uma jornada o aplicativo não coleta a sua localização.',
        visible: r.location,
      ),
      _Item(
        id: 'notifications',
        icon: Icons.notifications_outlined,
        name: 'Notificações',
        description: 'Aviso da jornada ativa, novas coletas e entregas e mudanças feitas pela gestão.',
        granted: r.notifications,
        essential: false,
        actionLabel: 'Permitir notificações',
        request: p.requestNotifications,
      ),
      _Item(
        id: 'battery',
        icon: Icons.battery_charging_full_rounded,
        name: 'Bateria sem restrições',
        description: 'Evita que o Android interrompa o GPS durante a jornada.',
        granted: r.batteryUnrestricted,
        essential: false,
        actionLabel: 'Liberar uso de bateria',
        request: p.requestBatteryExemption,
      ),
      _Item(
        id: 'activity',
        icon: Icons.directions_walk_rounded,
        name: 'Detecção de movimento',
        description: 'Reduz o consumo de bateria quando o veículo está parado.',
        granted: r.activity,
        essential: false,
        actionLabel: 'Permitir',
        request: p.requestActivity,
      ),
    ].where((i) => i.visible).toList();
  }

  Future<void> _run(_Item item) async {
    if (_busy.isNotEmpty) return;
    final perms = widget.controller.permissions;
    // Negada de forma definitiva: só as configurações do Android resolvem (sem repetir o pedido).
    if (_blocked.contains(item.id)) {
      await perms.openSettings();
      return;
    }
    if (item.explain != null) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(item.name),
          content: Text(item.explain!),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Agora não')),
            TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Continuar')),
          ],
        ),
      );
      if (ok != true || !mounted) return;
    }
    setState(() => _busy = item.id);
    try {
      final blocked = await item.request();
      await widget.controller.refreshPermissions();
      if (blocked && mounted) setState(() => _blocked.add(item.id));
    } finally {
      if (mounted) setState(() => _busy = '');
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final report = widget.controller.permissionReport;
      final ready = report.canStart;
      return Scaffold(
        appBar: AppBar(title: const Text('Permissões do aplicativo')),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
          children: [
            Text(
              'Configure as permissões necessárias para utilizar o Union World durante suas jornadas.',
              style: TextStyle(color: context.uw.muted),
            ),
            const SizedBox(height: 12),
            for (final item in _items(report))
              Padding(padding: const EdgeInsets.only(bottom: 8), child: _tile(context, item)),
            const SizedBox(height: 4),
            Text(
              'Câmera e galeria: o Android abre a câmera ou o seletor do sistema na hora, sem autorização antecipada.',
              style: TextStyle(color: context.uw.muted, fontSize: 12),
            ),
          ],
        ),
        bottomNavigationBar: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ActionButton(
                  label: 'Continuar',
                  icon: Icons.arrow_forward_rounded,
                  onPressed: ready ? () => Navigator.of(context).maybePop() : null,
                ),
                if (!ready)
                  TextButton(
                    onPressed: () => Navigator.of(context).maybePop(),
                    child: const Text('Agora não (não será possível iniciar jornadas)'),
                  ),
              ],
            ),
          ),
        ),
      );
    },
  );

  Widget _tile(BuildContext context, _Item item) {
    final blocked = !item.granted && _blocked.contains(item.id);
    final tone = item.granted
        ? context.uw.success
        : item.essential
        ? context.uw.danger
        : context.uw.warning;
    final status = item.granted
        ? 'Concedida'
        : blocked
        ? 'Bloqueada no Android'
        : item.essential
        ? 'Obrigatória'
        : 'Recomendada';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(item.icon, size: 22, color: context.scheme.primary),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(item.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(item.description, style: TextStyle(color: context.uw.muted, fontSize: 12)),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      Icon(item.granted ? Icons.check_circle_rounded : Icons.error_outline_rounded, size: 16, color: tone),
                      const SizedBox(width: 4),
                      Flexible(child: Text(status, style: TextStyle(color: tone, fontSize: 12, fontWeight: FontWeight.w700))),
                    ],
                  ),
                  if (!item.granted) ...[
                    const SizedBox(height: 8),
                    ActionButton(
                      style: ActionStyle.outlined,
                      label: blocked ? 'Abrir configurações' : item.actionLabel,
                      icon: blocked ? Icons.open_in_new_rounded : Icons.chevron_right_rounded,
                      loading: _busy == item.id,
                      onPressed: () => _run(item),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
