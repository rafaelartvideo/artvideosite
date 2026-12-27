import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Abre o modal de atualização. Opcional: "Mais tarde" fecha. Obrigatória: só fecha quando uma
/// jornada impede a instalação (então o usuário volta à jornada e o aviso reaparece depois).
Future<void> showUpdateDialog(BuildContext context, UpdateController updates) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => UpdateDialog(updates: updates),
  );
}

class UpdateDialog extends StatelessWidget {
  const UpdateDialog({super.key, required this.updates});
  final UpdateController updates;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: updates,
    builder: (context, _) {
      final entry = updates.available;
      // A atualização foi instalada ou deixou de existir: o modal se fecha sozinho.
      if (entry == null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (context.mounted) Navigator.of(context).maybePop();
        });
        return const SizedBox.shrink();
      }
      final blocker = updates.installBlocker;
      final mandatory = updates.mandatory;
      final stage = updates.stage;
      final canLeave = !mandatory || blocker != null;
      return PopScope(
        canPop: canLeave && !updates.busy,
        child: AlertDialog(
          scrollable: false,
          title: Column(
            children: [
              const UnionSymbol(height: 48),
              const SizedBox(height: 12),
              Text(
                mandatory ? 'Atualização obrigatória' : 'Nova versão disponível',
                textAlign: TextAlign.center,
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 20),
              ),
            ],
          ),
          content: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.55),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _Row('Versão instalada', '${updates.installedVersion} (${updates.installedBuild})'),
                  _Row('Nova versão', '${entry.version} (${entry.build})'),
                  _Row('Publicada em', formatDate(entry.publishedAt)),
                  _Row('Tamanho do download', formatBytes(entry.size ?? 0)),
                  if (mandatory && updates.mandatoryReason.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(updates.mandatoryReason, style: TextStyle(color: context.uw.warning, fontWeight: FontWeight.w600)),
                  ],
                  if (entry.changes.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Text('Novidades', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    for (final change in entry.changes)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 3),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [const Text('•  '), Expanded(child: Text(change))],
                        ),
                      ),
                  ],
                  const SizedBox(height: 12),
                  if (blocker != null)
                    InfoBanner(icon: Icons.route_rounded, text: blocker)
                  else
                    Text(
                      'Seus dados, a sessão e os registros ainda não enviados são mantidos.',
                      style: TextStyle(color: context.uw.muted, fontSize: 12),
                    ),
                  ..._status(context, stage),
                ],
              ),
            ),
          ),
          actions: _actions(context, stage, blocker, mandatory),
        ),
      );
    },
  );

  List<Widget> _status(BuildContext context, UpdateStage stage) {
    switch (stage) {
      case UpdateStage.downloading:
        return [
          const SizedBox(height: 14),
          LinearProgressIndicator(value: updates.total > 0 ? updates.progress : null),
          const SizedBox(height: 6),
          Text(
            updates.total > 0
                ? 'Baixando… ${updates.percent}% (${formatBytes(updates.received)} de ${formatBytes(updates.total)})'
                : 'Baixando…',
            style: TextStyle(color: context.uw.muted, fontSize: 12),
          ),
        ];
      case UpdateStage.verifying:
        return [
          const SizedBox(height: 14),
          const LinearProgressIndicator(),
          const SizedBox(height: 6),
          Text('Conferindo a integridade e a assinatura…', style: TextStyle(color: context.uw.muted, fontSize: 12)),
        ];
      case UpdateStage.awaitingPermission:
        return [
          const SizedBox(height: 14),
          InfoBanner(
            icon: Icons.security_rounded,
            color: context.scheme.primary,
            text: 'Autorize o Union World a instalar aplicativos na tela do Android que abriu e volte aqui para continuar.',
          ),
        ];
      case UpdateStage.installing:
      case UpdateStage.readyToInstall:
        return [
          const SizedBox(height: 14),
          InfoBanner(
            icon: Icons.system_update_rounded,
            color: context.scheme.primary,
            text: 'Confirme a instalação no instalador do Android. Se ele não abriu, toque em "Abrir instalador".',
          ),
        ];
      case UpdateStage.failed:
        return [
          const SizedBox(height: 14),
          InfoBanner(icon: Icons.error_outline_rounded, color: context.uw.danger, text: updates.error),
        ];
      case UpdateStage.idle:
      case UpdateStage.checking:
        return const [];
    }
  }

  List<Widget> _actions(BuildContext context, UpdateStage stage, String? blocker, bool mandatory) {
    void later() {
      updates.dismiss();
      Navigator.of(context).maybePop();
    }

    if (stage == UpdateStage.downloading) {
      return [TextButton(onPressed: updates.cancelDownload, child: const Text('Cancelar download'))];
    }
    if (updates.busy || stage == UpdateStage.installing) {
      return const [TextButton(onPressed: null, child: Text('Aguarde…'))];
    }
    if (stage == UpdateStage.awaitingPermission) {
      return [
        TextButton(onPressed: later, child: const Text('Cancelar')),
        FilledButton(onPressed: updates.continueInstall, child: const Text('Já autorizei')),
      ];
    }
    if (stage == UpdateStage.readyToInstall) {
      return [
        if (!mandatory) TextButton(onPressed: later, child: const Text('Fechar')),
        FilledButton(onPressed: updates.continueInstall, child: const Text('Abrir instalador')),
      ];
    }
    return [
      if (blocker != null)
        TextButton(onPressed: later, child: Text(mandatory ? 'Voltar à jornada' : 'Mais tarde'))
      else if (!mandatory)
        TextButton(onPressed: later, child: const Text('Mais tarde')),
      FilledButton(
        onPressed: blocker != null ? null : updates.startUpdate,
        child: Text(stage == UpdateStage.failed ? 'Tentar novamente' : 'Atualizar agora'),
      ),
    ];
  }
}

class _Row extends StatelessWidget {
  const _Row(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 2),
    child: Row(
      children: [
        Expanded(child: Text(label, style: TextStyle(color: context.uw.muted))),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w700)),
      ],
    ),
  );
}
