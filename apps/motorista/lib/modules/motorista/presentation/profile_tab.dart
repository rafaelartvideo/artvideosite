import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';

/// Dados do usuário, empresa atual, módulos liberados e saída.
class ProfileTab extends StatelessWidget {
  const ProfileTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) => ListView(
        key: const PageStorageKey('perfil'),
        padding: EdgeInsets.fromLTRB(UwSpace.lg, UwSpace.sm, UwSpace.lg, UwSpace.lg + MediaQuery.paddingOf(context).bottom),
        children: [
          const AccountCard(),
          const SizedBox(height: UwSpace.md),
          SectionCard(
            title: 'Conta',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _Info('Nome', session.employeeName),
                _Info('Empresa atual', session.organizationName),
                if (session.canChooseOrganization) _Info('Empresas com acesso', '${session.organizations.length}'),
              ],
            ),
          ),
          if (session.modules.length > 1) ...[
            const SizedBox(height: UwSpace.md),
            SectionCard(
              title: 'Seus módulos',
              child: Column(
                children: [
                  for (final module in session.modules)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(module.icon, color: context.scheme.primary),
                      title: Text(module.name),
                      trailing: const Icon(Icons.chevron_right_rounded),
                      onTap: () => Navigator.of(context).pushNamed(module.initialRoute),
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: UwSpace.lg),
          const LogoutButton(),
        ],
      ),
    );
  }
}

class _Info extends StatelessWidget {
  const _Info(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: UwSpace.sm),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
        Text(value),
      ],
    ),
  );
}
