import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/domain/profile.dart';
import 'package:motorista_union/modules/motorista/presentation/expenses.dart';
import 'package:motorista_union/modules/motorista/presentation/history_tab.dart';
import 'package:motorista_union/modules/motorista/presentation/journey_finance_sheet.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Telas abertas pelo menu do Perfil. Todas somente leitura sobre o cadastro da empresa.
class _Page extends StatelessWidget {
  const _Page({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(title)),
    body: SafeArea(
      top: false,
      child: ListView(padding: const EdgeInsets.all(UwSpace.lg), children: children),
    ),
  );
}

class VehiclePage extends StatefulWidget {
  const VehiclePage({super.key, required this.controller, required this.summary});
  final MotoristaController controller;
  final ProfileSummary summary;

  @override
  State<VehiclePage> createState() => _VehiclePageState();
}

class _VehiclePageState extends State<VehiclePage> {
  String? _photo;

  @override
  void initState() {
    super.initState();
    final path = widget.summary.vehiclePhotoPath;
    if (path.isNotEmpty) {
      widget.controller.backend.signedMediaUrl('logistics-vehicle-files', path).then((url) {
        if (mounted) setState(() => _photo = url);
      });
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final journey = widget.controller.journey;
      final vehicle = journey?.vehicle;
      final odometer = journey?.initialOdometerKm;
      final empty = vehicle == null || vehicle.isEmpty;
      return _Page(
        title: 'Meu veículo',
        children: [
          if (_photo != null)
            Padding(
              padding: const EdgeInsets.only(bottom: UwSpace.md),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(uwRadius),
                child: Image.network(
                  _photo!,
                  height: 180,
                  fit: BoxFit.cover,
                  cacheWidth: 1000,
                  errorBuilder: (_, _, _) => const SizedBox.shrink(),
                ),
              ),
            ),
          if (empty)
            UwEmptyState(
              icon: Icons.no_crash_outlined,
              title: widget.summary.vehiclePlate.isEmpty
                  ? 'Nenhum veículo atribuído.'
                  : [widget.summary.vehicleName, widget.summary.vehiclePlate].where((e) => e.isNotEmpty).join(' · '),
              message: 'Os dados completos aparecem quando o escritório montar a sua jornada.',
            )
          else
            Card(
              child: Padding(
                padding: const EdgeInsets.all(UwSpace.md),
                child: UwInfoGrid([
                  if (vehicle.name.isNotEmpty) ('Veículo', vehicle.name),
                  ('Marca', vehicle.brand),
                  ('Modelo', vehicle.model),
                  ('Placa', vehicle.plate),
                  ('Combustível', vehicle.fuelLabel),
                  ('Consumo médio', vehicle.consumptionLabel),
                  if (vehicle.tankLiters != null) ('Tanque', '${vehicle.tankLiters!.toStringAsFixed(0)} L'),
                  if (odometer != null) ('Hodômetro no início', '${odometer.toStringAsFixed(0)} km'),
                ]),
              ),
            ),
          const SizedBox(height: UwSpace.md),
          Text(
            'Dados cadastrados pela empresa no CRM. Para corrigir, fale com o escritório.',
            style: context.text.bodySmall?.copyWith(color: context.uw.muted),
          ),
        ],
      );
    },
  );
}

class JourneysPage extends StatelessWidget {
  const JourneysPage({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Minhas jornadas')),
    body: SafeArea(top: false, child: HistoryTab(controller: controller)),
  );
}

class DriverFinancePage extends StatelessWidget {
  const DriverFinancePage({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: controller,
    builder: (context, _) {
      final journey = controller.journey;
      return _Page(
        title: 'Financeiro',
        children: [
          const Card(
            child: Padding(
              padding: EdgeInsets.all(UwSpace.md),
              child: UwValueRow('Ganhos do motorista', notConfigured, icon: Icons.payments_outlined, muted: true),
            ),
          ),
          const SizedBox(height: UwSpace.md),
          if (journey != null && journey.started)
            ActionButton(
              label: 'Financeiro da jornada atual',
              icon: Icons.account_balance_wallet_outlined,
              onPressed: () => showJourneyFinance(context, controller, journey),
            )
          else
            const Text('Nenhuma jornada em andamento. O resumo financeiro aparece durante a jornada.'),
          const SizedBox(height: UwSpace.sm),
          ActionButton(
            style: ActionStyle.outlined,
            label: 'Jornadas encerradas',
            icon: Icons.history_rounded,
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => JourneysPage(controller: controller)),
            ),
          ),
        ],
      );
    },
  );
}

/// Despesas da jornada aberta e, abaixo, as jornadas encerradas com o total de cada uma.
class ExpensesPage extends StatelessWidget {
  const ExpensesPage({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Minhas despesas')),
    body: SafeArea(
      top: false,
      child: ListenableBuilder(
        listenable: controller,
        builder: (context, _) {
          final journey = controller.journey;
          return Column(
            children: [
              if (journey != null && journey.started)
                Padding(
                  padding: const EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.sm),
                  child: SizedBox(
                    width: double.infinity,
                    child: ActionButton(
                      label: 'Despesas da jornada atual',
                      icon: Icons.add_card_outlined,
                      onPressed: () => showExpenses(context, controller, journey),
                    ),
                  ),
                ),
              Expanded(child: HistoryTab(controller: controller)),
            ],
          );
        },
      ),
    ),
  );
}

class PersonalDataPage extends StatelessWidget {
  const PersonalDataPage({super.key, required this.summary});
  final ProfileSummary summary;

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) => _Page(
        title: 'Dados pessoais',
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(UwSpace.md),
              child: UwInfoGrid([
                ('Nome', session.employeeName),
                ('Empresa', session.organizationName),
                ('Função', summary.functionName.isEmpty ? 'Motorista' : summary.functionName),
              ]),
            ),
          ),
          const SizedBox(height: UwSpace.md),
          const AccountCard(),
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

/// Dúvidas do dia a dia e o registro técnico do GPS, para enviar ao suporte da empresa.
class HelpPage extends StatelessWidget {
  const HelpPage({super.key, required this.controller});
  final MotoristaController controller;

  static const _topics = [
    ('O GPS mostra "Sem sinal"', 'Vá para um local aberto e confira se a localização do aparelho está ligada. O aplicativo tenta religar o rastreamento sozinho.'),
    ('O GPS mostra "Sem permissão"', 'Abra Permissões no Perfil e libere a localização o tempo todo.'),
    ('Estou sem internet', 'Confirmações, despesas e ocorrências ficam guardadas no aparelho e são enviadas quando a conexão voltar.'),
    ('O aplicativo fechou no meio de uma confirmação', 'Abra a confirmação de novo: o que foi preenchido e as fotos voltam como rascunho.'),
  ];

  Future<void> _copy(BuildContext context) async {
    final lines = await controller.tracking.diagnostics();
    await Clipboard.setData(ClipboardData(text: lines.join('\n')));
    if (context.mounted) {
      showMessage(context, lines.isEmpty ? 'Ainda não há registros do GPS.' : 'Diagnóstico do GPS copiado.');
    }
  }

  @override
  Widget build(BuildContext context) => _Page(
    title: 'Ajuda e suporte',
    children: [
      for (final (question, answer) in _topics)
        Padding(
          padding: const EdgeInsets.only(bottom: UwSpace.sm),
          child: Card(
            child: ExpansionTile(
              shape: const Border(),
              title: Text(question, style: context.text.titleSmall),
              childrenPadding: const EdgeInsets.fromLTRB(UwSpace.lg, 0, UwSpace.lg, UwSpace.md),
              expandedAlignment: Alignment.centerLeft,
              children: [Text(answer)],
            ),
          ),
        ),
      const SizedBox(height: UwSpace.sm),
      ActionButton(
        style: ActionStyle.outlined,
        label: 'Copiar diagnóstico do GPS',
        icon: Icons.copy_rounded,
        onPressed: () => _copy(context),
      ),
      const SizedBox(height: UwSpace.sm),
      Text(
        'O registro não tem endereços, coordenadas nem dados de clientes. Envie ao escritório da sua empresa se o GPS falhar.',
        style: context.text.bodySmall?.copyWith(color: context.uw.muted),
      ),
    ],
  );
}
