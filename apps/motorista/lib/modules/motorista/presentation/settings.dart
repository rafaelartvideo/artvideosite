import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/modules/motorista/presentation/permissions_screen.dart';

Future<void> openSettings(BuildContext context, MotoristaController controller) => Navigator.of(context).push(
  MaterialPageRoute<void>(builder: (_) => SettingsPage(controller: controller)),
);

/// Ajustes do aparelho: permissões, envio dos registros, aparência, notificações e versão.
class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Ajustes')),
    body: SafeArea(
      top: false,
      child: ListenableBuilder(
        listenable: Listenable.merge([controller, controller.engine]),
        builder: (context, _) {
          final c = controller;
          final report = c.permissionReport;
          final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
          return ListView(
            padding: const EdgeInsets.all(UwSpace.lg),
            children: [
              SectionCard(
                title: 'Permissões',
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(report.complete ? 'Tudo configurado.' : report.guidance.first, style: muted),
                    const SizedBox(height: UwSpace.sm),
                    ActionButton(
                      style: ActionStyle.outlined,
                      label: 'Permissões do aplicativo',
                      icon: Icons.chevron_right_rounded,
                      onPressed: () => openPermissions(context, c),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: UwSpace.md),
              SectionCard(
                title: 'Envio de registros',
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      c.lastSyncAt == null ? 'Ainda não sincronizado.' : 'Última atualização: ${formatDateTime(c.lastSyncAt)}',
                      style: muted,
                    ),
                    const SizedBox(height: UwSpace.xs),
                    Text(c.pendingCount == 0 ? 'Nada pendente de envio.' : '${c.pendingCount} aguardando envio.'),
                    for (final op in c.failedOps) _FailedOp(controller: c, op: op),
                    if (c.pendingCount > 0 && c.online)
                      Padding(
                        padding: const EdgeInsets.only(top: UwSpace.sm),
                        child: OutlinedButton(onPressed: c.drainOutbox, child: const Text('Enviar agora')),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: UwSpace.md),
              const AppPreferencesSection(),
            ],
          );
        },
      ),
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
