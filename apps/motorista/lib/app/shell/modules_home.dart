import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';

/// Tela inicial para quem tem mais de um módulo: só os módulos liberados, na ordem do registro.
/// Quem tem um único módulo nunca vê esta tela (entra direto nele).
class ModulesHome extends StatelessWidget {
  const ModulesHome({super.key});

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return Scaffold(
      appBar: AppBar(
        title: const Text(appName),
        actions: [
          const OrganizationSwitcher(),
          IconButton(
            tooltip: 'Conta e ajustes',
            icon: const Icon(Icons.account_circle_outlined),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const AccountPage())),
          ),
        ],
      ),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: session,
          builder: (context, _) => ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Row(
                children: [
                  OrganizationAvatar(
                    organizationId: session.access?.organizationId ?? '',
                    name: session.organizationName,
                    size: 48,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Olá, ${session.employeeName.split(' ').first}',
                          style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w800),
                        ),
                        Text(session.organizationName, style: TextStyle(color: context.uw.muted)),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              for (final module in session.modules)
                Card(
                  child: ListTile(
                    leading: Icon(module.icon, color: context.scheme.primary),
                    title: Text(module.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: module.description.isEmpty ? null : Text(module.description),
                    trailing: const Icon(Icons.chevron_right_rounded),
                    onTap: () => Navigator.of(context).pushNamed(module.initialRoute),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Conta, empresa, aparência, versão e saída (usada na tela de módulos).
class AccountPage extends StatelessWidget {
  const AccountPage({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Conta e ajustes')),
    body: SafeArea(
      child: ListView(padding: const EdgeInsets.all(16), children: const [AccountSettings()]),
    ),
  );
}
