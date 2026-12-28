import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/history_filter.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';

/// Motorista, veículo da jornada, números da operação, módulos e saída. Dados administrativos
/// são somente leitura: quem os altera é o escritório, no CRM.
class ProfileTab extends StatelessWidget {
  const ProfileTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return ListenableBuilder(
      listenable: Listenable.merge([session, controller]),
      builder: (context, _) => ListView(
        key: const PageStorageKey('perfil'),
        padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.lg + MediaQuery.paddingOf(context).bottom),
        children: [
          Text('Perfil', style: context.text.headlineSmall),
          const UwSectionTitle('Motorista'),
          _DriverCard(name: session.employeeName, organization: session.organizationName),
          const UwSectionTitle('Veículo'),
          _VehicleCard(journey: controller.journey),
          const UwSectionTitle('Informações operacionais'),
          _OperationsCard(controller: controller),
          if (session.modules.length > 1) ...[
            const UwSectionTitle('Seus módulos'),
            Card(
              child: Column(
                children: [
                  for (final module in session.modules)
                    ListTile(
                      leading: Icon(module.icon, color: context.scheme.primary),
                      title: Text(module.name),
                      trailing: const Icon(Icons.chevron_right_rounded),
                      onTap: () => Navigator.of(context).pushNamed(module.initialRoute),
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: UwSpace.xl),
          const LogoutButton(),
        ],
      ),
    );
  }
}

class _DriverCard extends StatelessWidget {
  const _DriverCard({required this.name, required this.organization});
  final String name;
  final String organization;

  @override
  Widget build(BuildContext context) {
    final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    final initials = [
      if (words.isNotEmpty) words.first.substring(0, 1),
      if (words.length > 1) words.last.substring(0, 1),
    ].join().toUpperCase();
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Row(
          children: [
            CircleAvatar(
              radius: 28,
              backgroundColor: context.scheme.primary.withValues(alpha: 0.14),
              child: Text(initials, style: context.text.titleLarge?.copyWith(color: context.scheme.primary)),
            ),
            const SizedBox(width: UwSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(name, style: context.text.titleMedium),
                  Text(organization, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
                ],
              ),
            ),
            const OrganizationSwitcher(),
          ],
        ),
      ),
    );
  }
}

class _VehicleCard extends StatelessWidget {
  const _VehicleCard({required this.journey});
  final Journey? journey;

  @override
  Widget build(BuildContext context) {
    final vehicle = journey?.vehicle;
    if (vehicle == null || vehicle.isEmpty) {
      return const Card(
        child: UwEmptyState(
          icon: Icons.no_crash_outlined,
          title: 'Nenhum veículo atribuído.',
          message: 'O veículo aparece quando o escritório montar a sua jornada.',
        ),
      );
    }
    final odometer = journey!.initialOdometerKm;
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
                Expanded(child: Text(vehicle.name.isEmpty ? vehicle.plate : vehicle.name, style: context.text.titleMedium)),
              ],
            ),
            const SizedBox(height: UwSpace.sm),
            UwInfoGrid([
              ('Marca', vehicle.brand),
              ('Modelo', vehicle.model),
              ('Placa', vehicle.plate),
              ('Combustível', vehicle.fuelLabel),
              ('Consumo médio', vehicle.consumptionLabel),
              (
                'Hodômetro no início',
                odometer == null ? notConfigured : '${odometer.toStringAsFixed(0)} km',
              ),
              if (vehicle.tankLiters != null) ('Tanque', '${vehicle.tankLiters!.toStringAsFixed(0)} L'),
            ]),
          ],
        ),
      ),
    );
  }
}

/// Números das jornadas já baixadas (as mais recentes); o total vem do servidor.
class _OperationsCard extends StatefulWidget {
  const _OperationsCard({required this.controller});
  final MotoristaController controller;

  @override
  State<_OperationsCard> createState() => _OperationsCardState();
}

class _OperationsCardState extends State<_OperationsCard> {
  static const _sample = 10;
  String _loadedFor = '';
  ({int pickups, int deliveries})? _counts;

  List<Json> get _recent =>
      widget.controller.history.where((r) => !isCancelledJourney(r)).take(_sample).toList();

  Future<void> _load(List<Json> rows, String key) async {
    var pickups = 0, deliveries = 0, read = 0;
    for (final row in rows) {
      final detail = await widget.controller.historySummary(str(row['id']));
      if (!mounted || key != _loadedFor) return;
      if (detail == null) continue;
      final totals = HistoryTotals.of(detail);
      pickups += totals.pickups;
      deliveries += totals.deliveries;
      read++;
    }
    if (read == rows.length && rows.isNotEmpty) setState(() => _counts = (pickups: pickups, deliveries: deliveries));
  }

  @override
  Widget build(BuildContext context) {
    final rows = _recent;
    final key = [for (final r in rows) str(r['id'])].join();
    if (key != _loadedFor) {
      _loadedFor = key;
      _counts = null;
      WidgetsBinding.instance.addPostFrameCallback((_) => _load(rows, key));
    }
    final distance = rows.fold<double>(0, (sum, r) => sum + (traveledKm(r) ?? 0));
    final counts = _counts;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            UwValueRow('Jornadas encerradas', '${widget.controller.historyTotal}', icon: Icons.flag_outlined),
            if (rows.isNotEmpty) ...[
              Padding(
                padding: const EdgeInsets.symmetric(vertical: UwSpace.xs),
                child: Text(
                  'Nas últimas ${plural(rows.length, 'jornada concluída', 'jornadas concluídas')}:',
                  style: context.text.bodySmall?.copyWith(color: context.uw.muted),
                ),
              ),
              UwValueRow('Coletas', counts == null ? '—' : '${counts.pickups}', icon: Icons.south_west_rounded),
              UwValueRow('Entregas', counts == null ? '—' : '${counts.deliveries}', icon: Icons.north_east_rounded),
              UwValueRow('Distância percorrida', kmLabel(distance) ?? notConfigured, icon: Icons.route_outlined),
            ],
            const UwValueRow('Ganhos', notConfigured, icon: Icons.payments_outlined, muted: true),
          ],
        ),
      ),
    );
  }
}
