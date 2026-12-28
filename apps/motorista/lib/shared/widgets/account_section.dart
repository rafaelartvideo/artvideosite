import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/shared/widgets/notification_preferences.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/about_page.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Cartão com título, usado nas telas de ajustes de qualquer módulo.
class SectionCard extends StatelessWidget {
  const SectionCard({super.key, required this.title, required this.child});
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 10),
          child,
        ],
      ),
    ),
  );
}

/// Botão de troca de empresa. Só aparece para quem tem acesso a mais de uma.
class OrganizationSwitcher extends StatelessWidget {
  const OrganizationSwitcher({super.key});

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) {
        if (!session.canChooseOrganization) return const SizedBox.shrink();
        return PopupMenuButton<String>(
          tooltip: 'Trocar de empresa',
          icon: const Icon(Icons.swap_horiz_rounded),
          enabled: !session.busy,
          onSelected: (id) async {
            final reason = await session.switchOrganization(id);
            if (reason != null && context.mounted) showMessage(context, reason, tone: FeedbackTone.warning);
          },
          itemBuilder: (_) => [
            for (final o in session.organizations)
              PopupMenuItem(
                value: o.id,
                child: Row(
                  children: [
                    OrganizationAvatar(organizationId: o.id, name: o.name, size: 32, compact: true),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        o.name,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontWeight: o.id == session.access?.organizationId ? FontWeight.w800 : FontWeight.w500),
                      ),
                    ),
                    if (o.id == session.access?.organizationId) const Icon(Icons.check_rounded, size: 18),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }
}

/// Quem está conectado e em qual empresa, com a troca quando há mais de uma.
class AccountCard extends StatelessWidget {
  const AccountCard({super.key});

  @override
  Widget build(BuildContext context) {
    final session = AppScope.of(context).session;
    return ListenableBuilder(
      listenable: session,
      builder: (context, _) => Card(
        child: ListTile(
          leading: OrganizationAvatar(
            organizationId: session.access?.organizationId ?? '',
            name: session.organizationName,
            size: 44,
          ),
          title: Text(session.employeeName, style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(session.organizationName),
          trailing: const OrganizationSwitcher(),
        ),
      ),
    );
  }
}

/// Aparência, notificações e versão/atualização: preferências do aparelho.
class AppPreferencesSection extends StatelessWidget {
  const AppPreferencesSection({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return ListenableBuilder(
      listenable: Listenable.merge([app.prefs, app.updates]),
      builder: (context, _) {
        final updates = app.updates;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SectionCard(
              title: 'Aparência',
              child: SegmentedButton<ThemeMode>(
                showSelectedIcon: false,
                segments: const [
                  ButtonSegment(value: ThemeMode.system, label: Text('Sistema')),
                  ButtonSegment(value: ThemeMode.light, label: Text('Claro')),
                  ButtonSegment(value: ThemeMode.dark, label: Text('Escuro')),
                ],
                selected: {app.prefs.themeMode},
                onSelectionChanged: (s) => app.prefs.setThemeMode(s.first),
              ),
            ),
            if (app.push case final push? when push.available) ...[
              const SizedBox(height: UwSpace.md),
              NotificationPreferences(push: push),
            ],
            const SizedBox(height: UwSpace.md),
            Card(
              child: ListTile(
                leading: Badge(isLabelVisible: updates.hasUpdate, child: const Icon(Icons.info_outline_rounded)),
                title: const Text('Sobre o aplicativo', style: TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(
                  updates.hasUpdate
                      ? 'Nova versão ${updates.available!.version} disponível'
                      : 'Versão ${updates.installedVersion} (${updates.installedBuild})',
                ),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const AboutPage())),
              ),
            ),
          ],
        );
      },
    );
  }
}

class LogoutButton extends StatelessWidget {
  const LogoutButton({super.key});

  @override
  Widget build(BuildContext context) => ActionButton(
    style: ActionStyle.outlined,
    buttonStyle: OutlinedButton.styleFrom(foregroundColor: context.uw.danger),
    onPressed: () => confirmLogout(context),
    icon: Icons.logout_rounded,
    label: 'Sair da conta',
  );
}

/// Conta, preferências e saída: usada por quem abre os ajustes fora de um módulo.
class AccountSettings extends StatelessWidget {
  const AccountSettings({super.key});

  @override
  Widget build(BuildContext context) => const Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      AccountCard(),
      SizedBox(height: UwSpace.md),
      AppPreferencesSection(),
      SizedBox(height: UwSpace.lg),
      LogoutButton(),
    ],
  );
}

/// Pede confirmação (avisando o que se perde) e encerra a sessão central.
Future<void> confirmLogout(BuildContext context) async {
  final session = AppScope.of(context).session;
  final warn = session.logoutWarning?.call() ?? 'Você precisará entrar novamente.';
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Sair da conta?'),
      content: Text(warn),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(90, 44)),
          onPressed: () => Navigator.pop(ctx, true),
          child: const Text('Sair'),
        ),
      ],
    ),
  );
  if (ok == true) await session.logout();
}
