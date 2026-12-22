import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/theme/theme.dart';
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
            if (reason != null && context.mounted) showMessage(context, reason);
          },
          itemBuilder: (_) => [
            for (final o in session.organizations)
              CheckedPopupMenuItem(
                value: o.id,
                checked: o.id == session.access?.organizationId,
                child: Text(o.name),
              ),
          ],
        );
      },
    );
  }
}

/// Conta, empresa, aparência, versão/atualização e saída: iguais em todos os módulos.
class AccountSettings extends StatelessWidget {
  const AccountSettings({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return ListenableBuilder(
      listenable: Listenable.merge([app.session, app.prefs, app.updates]),
      builder: (context, _) {
        final session = app.session;
        final updates = app.updates;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              child: ListTile(
                leading: const Icon(Icons.person_outline_rounded),
                title: Text(session.employeeName, style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(session.organizationName),
                trailing: const OrganizationSwitcher(),
              ),
            ),
            const SizedBox(height: 12),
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
            const SizedBox(height: 12),
            SectionCard(
              title: 'Aplicativo',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('$appName · versão ${updates.installedVersion} (${updates.installedBuild})'),
                  const SizedBox(height: 6),
                  if (updates.available) ...[
                    Text(
                      'Nova versão ${updates.info!.version} disponível.',
                      style: TextStyle(color: context.scheme.primary, fontWeight: FontWeight.w700),
                    ),
                    if (updates.info!.notes.isNotEmpty)
                      Text(updates.info!.notes, style: TextStyle(color: context.uw.muted, fontSize: 12)),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: () => launchUrl(Uri.parse(updates.info!.url), mode: LaunchMode.externalApplication),
                      icon: const Icon(Icons.download_rounded, size: 18),
                      label: const Text('Baixar atualização'),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Após baixar, abra o arquivo para instalar por cima. Seus dados são mantidos.',
                      style: TextStyle(color: context.uw.muted, fontSize: 12),
                    ),
                  ] else
                    Text('Você está na versão mais recente.', style: TextStyle(color: context.uw.muted, fontSize: 13)),
                  const SizedBox(height: 8),
                  OutlinedButton(onPressed: updates.check, child: const Text('Verificar atualização')),
                  const SizedBox(height: 4),
                  TextButton(
                    onPressed: () => launchUrl(Uri.parse(apkDownloadUrl), mode: LaunchMode.externalApplication),
                    child: const Text('Link de instalação'),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(foregroundColor: context.uw.danger),
              onPressed: () => confirmLogout(context),
              icon: const Icon(Icons.logout_rounded, size: 18),
              label: const Text('Sair da conta'),
            ),
          ],
        );
      },
    );
  }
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
