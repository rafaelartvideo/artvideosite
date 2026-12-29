import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/profile.dart';
import 'package:motorista_union/modules/motorista/presentation/earnings_page.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';
import 'package:motorista_union/modules/motorista/presentation/profile_pages.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/about_page.dart';

/// Perfil do motorista: quem é, o veículo, os números e os atalhos. Dados administrativos são
/// somente leitura: quem os altera é o escritório, no CRM.
class ProfileTab extends StatefulWidget {
  const ProfileTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  State<ProfileTab> createState() => _ProfileTabState();
}

class _ProfileTabState extends State<ProfileTab> {
  ProfileSummary _summary = const ProfileSummary();
  String? _photo;
  String _loadedFor = '';

  MotoristaController get _c => widget.controller;

  /// Recarrega ao trocar de empresa ou de jornada (muda o veículo) e quando uma parada muda os totais.
  void _load() {
    final key = '${_c.org}/${_c.journey?.id}/${_c.journey?.progress.done ?? 0}/${_c.historyTotal}';
    if (key == _loadedFor) return;
    _loadedFor = key;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final summary = await _c.profileSummary();
      if (!mounted || key != _loadedFor) return;
      setState(() {
        _summary = summary;
        if (summary.photoPath.isEmpty) _photo = null;
      });
      if (summary.photoPath.isEmpty) return;
      final url = await _c.backend.signedMediaUrl('registration-photos', summary.photoPath);
      if (mounted && key == _loadedFor) setState(() => _photo = url);
    });
  }

  void _open(Widget page) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => page));

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final session = app.session;
    return ListenableBuilder(
      listenable: Listenable.merge([session, _c, app.updates]),
      builder: (context, _) {
        _load();
        final journey = _c.journey;
        final vehicle = journey != null && !journey.vehicle.isEmpty
            ? (journey.vehicle.name, journey.vehicle.plate)
            : (_summary.vehicleName, _summary.vehiclePlate);
        final vehicleLine = [vehicle.$1, vehicle.$2].where((e) => e.isNotEmpty).join(' · ');
        final role = _summary.functionName.isEmpty ? 'Motorista' : _summary.functionName;
        final muted = context.text.bodySmall?.copyWith(fontSize: 13, color: context.uw.muted);
        final menu = <(IconData, String, VoidCallback, bool)>[
          (Icons.directions_car_outlined, 'Meu veículo', () => _open(VehiclePage(controller: _c, summary: _summary)), false),
          (Icons.route_outlined, 'Minhas jornadas', () => _open(JourneysPage(controller: _c)), false),
          (Icons.account_balance_wallet_outlined, 'Meus ganhos', () => _open(EarningsPage(controller: _c)), false),
          (Icons.receipt_long_outlined, 'Minhas despesas', () => _open(ExpensesPage(controller: _c)), false),
          (Icons.person_outline_rounded, 'Dados pessoais', () => _open(PersonalDataPage(summary: _summary)), false),
          (Icons.verified_user_outlined, 'Permissões', () => openPermissions(context, _c), false),
          (Icons.file_download_outlined, 'Atualizações', () => _open(const AboutPage()), app.updates.hasUpdate),
          (Icons.help_outline_rounded, 'Ajuda e suporte', () => _open(HelpPage(controller: _c)), false),
        ];
        return ListView(
          key: const PageStorageKey('perfil'),
          padding: EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.lg, UwSpace.lg + MediaQuery.paddingOf(context).bottom),
          children: [
            Center(child: DriverAvatar(url: _photo)),
            const SizedBox(height: UwSpace.md),
            Text(session.employeeName, textAlign: TextAlign.center, style: context.text.headlineSmall),
            const SizedBox(height: UwSpace.xs),
            Text('$role · ${session.organizationName}', textAlign: TextAlign.center, style: muted),
            if (vehicleLine.isNotEmpty) ...[
              const SizedBox(height: UwSpace.xs),
              Text(vehicleLine, textAlign: TextAlign.center, style: muted),
            ],
            const SizedBox(height: UwSpace.lg),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _Stat(value: _summary.deliveries?.toString() ?? '—', label: 'Entregas', color: context.uw.success),
                _Stat(value: _summary.pickups?.toString() ?? '—', label: 'Coletas', color: context.uw.pickup),
                _Stat(value: activityLabel(_summary.activeSince, DateTime.now()), label: 'Tempo de atividade'),
              ],
            ),
            const SizedBox(height: UwSpace.md),
            Card(
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: [
                  for (final (i, (icon, title, onTap, badge)) in menu.indexed) ...[
                    if (i > 0) const Divider(indent: UwSpace.md, endIndent: UwSpace.md),
                    ListTile(
                      leading: Badge(isLabelVisible: badge, child: Icon(icon, size: 20, color: context.uw.muted)),
                      minLeadingWidth: 20,
                      horizontalTitleGap: UwSpace.md,
                      title: Text(title, style: context.text.bodyLarge),
                      trailing: Icon(Icons.chevron_right_rounded, size: 20, color: context.uw.muted),
                      onTap: onTap,
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: UwSpace.md),
            Text('Union World · Versão ${app.updates.installedVersion}', textAlign: TextAlign.center, style: muted),
          ],
        );
      },
    );
  }
}

/// Foto circular do motorista; sem foto, o avatar padrão.
class DriverAvatar extends StatelessWidget {
  const DriverAvatar({super.key, this.url, this.size = 88});
  final String? url;
  final double size;

  @override
  Widget build(BuildContext context) {
    final placeholder = Icon(Icons.person_outline_rounded, size: size * 0.42, color: context.uw.muted);
    return Semantics(
      image: true,
      label: 'Foto do motorista',
      child: Container(
        width: size,
        height: size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(color: context.scheme.surfaceContainerHighest, shape: BoxShape.circle),
        child: url == null
            ? placeholder
            : Image.network(
                url!,
                fit: BoxFit.cover,
                cacheWidth: (size * MediaQuery.devicePixelRatioOf(context)).round(),
                errorBuilder: (_, _, _) => placeholder,
              ),
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.value, required this.label, this.color});
  final String value;
  final String label;
  final Color? color;

  @override
  Widget build(BuildContext context) => Expanded(
    child: Semantics(
      container: true,
      label: '$label: $value',
      excludeSemantics: true,
      child: Column(
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(value, style: context.text.titleLarge?.copyWith(color: color)),
          ),
          Text(label, textAlign: TextAlign.center, style: context.text.bodySmall?.copyWith(fontSize: 13)),
        ],
      ),
    ),
  );
}
