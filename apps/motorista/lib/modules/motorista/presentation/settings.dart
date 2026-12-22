import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

class SettingsTab extends StatelessWidget {
  const SettingsTab({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => MessageListener(
    source: controller,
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
            SectionCard(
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
            SectionCard(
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
            const AccountSettings(),
          ],
        );
      },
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
