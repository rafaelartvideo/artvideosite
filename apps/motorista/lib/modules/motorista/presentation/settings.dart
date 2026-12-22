import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

class SettingsTab extends StatelessWidget {
  const SettingsTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => MessageListener(
    controller: controller,
    child: ListenableBuilder(
      listenable: Listenable.merge([controller, controller.engine]),
      builder: (context, _) {
        final c = controller;
        final report = c.permissionReport;
        return ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            Text('Ajustes', style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 12),
            Card(
              child: ListTile(
                leading: const Icon(Icons.person_outline_rounded),
                title: Text(c.employeeName, style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(c.orgName),
              ),
            ),
            const SizedBox(height: 12),
            _Section(
              title: 'Aparência',
              child: SegmentedButton<ThemeMode>(
                showSelectedIcon: false,
                segments: const [
                  ButtonSegment(value: ThemeMode.system, label: Text('Sistema')),
                  ButtonSegment(value: ThemeMode.light, label: Text('Claro')),
                  ButtonSegment(value: ThemeMode.dark, label: Text('Escuro')),
                ],
                selected: {c.themeMode},
                onSelectionChanged: (s) => c.setThemeMode(s.first),
              ),
            ),
            const SizedBox(height: 12),
            _Section(
              title: 'Permissões',
              child: Column(
                children: [
                  _PermRow('Localização do aparelho (GPS)', report.serviceEnabled),
                  _PermRow('Localização permitida', report.location),
                  _PermRow('Localização o tempo todo', report.background),
                  _PermRow('Notificações', report.notifications),
                  _PermRow('Sem otimização de bateria', report.batteryUnrestricted),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(child: OutlinedButton(onPressed: c.refreshPermissions, child: const Text('Verificar'))),
                      const SizedBox(width: 8),
                      Expanded(child: OutlinedButton(onPressed: c.permissions.openSettings, child: const Text('Configurações'))),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _Section(
              title: 'Envio de registros',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    c.lastSyncAt == null ? 'Ainda não sincronizado.' : 'Última atualização: ${formatDateTime(c.lastSyncAt)}',
                    style: TextStyle(color: context.uw.muted, fontSize: 13),
                  ),
                  const SizedBox(height: 4),
                  Text(c.pendingCount == 0 ? 'Nada pendente de envio.' : '${c.pendingCount} aguardando envio.'),
                  for (final op in c.failedOps) _FailedOp(controller: c, op: op),
                  if (c.pendingCount > 0 && c.online)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: OutlinedButton(onPressed: c.drainOutbox, child: const Text('Enviar agora')),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _Section(
              title: 'Aplicativo',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Versão ${c.installedVersion} (${c.installedBuild})'),
                  const SizedBox(height: 6),
                  if (c.updateAvailable) ...[
                    Text('Nova versão ${c.update!.version} disponível.', style: TextStyle(color: context.scheme.primary, fontWeight: FontWeight.w700)),
                    if (c.update!.notes.isNotEmpty) Text(c.update!.notes, style: TextStyle(color: context.uw.muted, fontSize: 12)),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: () => launchUrl(Uri.parse(c.update!.url), mode: LaunchMode.externalApplication),
                      icon: const Icon(Icons.download_rounded, size: 18),
                      label: const Text('Baixar atualização'),
                    ),
                    const SizedBox(height: 4),
                    Text('Após baixar, abra o arquivo para instalar por cima. Seus dados são mantidos.', style: TextStyle(color: context.uw.muted, fontSize: 12)),
                  ] else
                    Text('Você está na versão mais recente.', style: TextStyle(color: context.uw.muted, fontSize: 13)),
                  const SizedBox(height: 8),
                  OutlinedButton(onPressed: c.checkForUpdate, child: const Text('Verificar atualização')),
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
              onPressed: () => _logout(context, c),
              icon: const Icon(Icons.logout_rounded, size: 18),
              label: const Text('Sair da conta'),
            ),
          ],
        );
      },
    ),
  );

  Future<void> _logout(BuildContext context, MotoristaController c) async {
    final warn = c.journey?.started == true
        ? 'Há uma jornada em andamento. Ao sair, o rastreamento será interrompido.'
        : c.hasUnsynced
        ? 'Há registros ainda não enviados. Eles ficam guardados neste aparelho até você entrar de novo.'
        : 'Você precisará entrar novamente.';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Sair da conta?'),
        content: Text(warn),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
          FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(90, 44)), onPressed: () => Navigator.pop(ctx, true), child: const Text('Sair')),
        ],
      ),
    );
    if (ok == true) await c.logout();
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.child});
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

class _PermRow extends StatelessWidget {
  const _PermRow(this.label, this.ok);
  final String label;
  final bool ok;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 3),
    child: Row(
      children: [
        Icon(ok ? Icons.check_circle_rounded : Icons.error_outline_rounded, size: 18, color: ok ? context.uw.success : context.uw.warning),
        const SizedBox(width: 8),
        Expanded(child: Text(label, style: const TextStyle(fontSize: 13))),
      ],
    ),
  );
}

class _FailedOp extends StatelessWidget {
  const _FailedOp({required this.controller, required this.op});
  final MotoristaController controller;
  final PendingOp op;

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(top: 8),
    padding: const EdgeInsets.all(10),
    decoration: BoxDecoration(
      color: context.uw.danger.withValues(alpha: 0.1),
      borderRadius: BorderRadius.circular(10),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Registro recusado: ${_label(op)}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
        if ((op.error ?? '').isNotEmpty) Text(op.error ?? '', style: const TextStyle(fontSize: 12)),
        Row(
          children: [
            TextButton(onPressed: () => controller.retryFailed(op.id), child: const Text('Tentar de novo')),
            TextButton(onPressed: () => controller.discardFailed(op.id), child: const Text('Descartar')),
          ],
        ),
      ],
    ),
  );

  String _label(PendingOp op) => switch (op.kind) {
    OpKind.displacement => 'saída para o endereço',
    OpKind.arrive => 'chegada',
    OpKind.confirm => 'confirmação',
    OpKind.expense => 'despesa',
    OpKind.syncEvidence => 'evidência da OS',
  };
}
