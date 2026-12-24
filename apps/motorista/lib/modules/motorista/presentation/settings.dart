import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';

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
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    report.complete ? 'Tudo configurado.' : report.guidance.first,
                    style: TextStyle(color: context.uw.muted, fontSize: 13),
                  ),
                  const SizedBox(height: 8),
                  ActionButton(
                    style: ActionStyle.outlined,
                    label: 'Permissões do aplicativo',
                    icon: Icons.chevron_right_rounded,
                    onPressed: () => openPermissions(context, c),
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
