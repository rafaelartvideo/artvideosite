import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Abre o modal de atualização. Opcional: "Mais tarde" fecha. Obrigatória: não fecha.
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
          if (context.mounted) Navigator.of(context).pop();
        });
        return const SizedBox.shrink();
      }
      final notice = updates.installNotice;
      final mandatory = updates.mandatory;
      final deferrable = updates.deferrable;
      final stage = updates.stage;
      return PopScope(
        // O botão voltar do Android vale como "Mais tarde", quando dá para adiar.
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop && deferrable && !updates.busy) _later(context);
        },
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
                  if (notice != null) ...[
                    InfoBanner(icon: Icons.route_rounded, text: notice),
                    const SizedBox(height: 8),
                  ],
                  Text(
                    'Seus dados, a sessão e os registros ainda não enviados são mantidos.',
                    style: TextStyle(color: context.uw.muted, fontSize: 12),
                  ),
                  ..._status(context, stage),
                ],
              ),
            ),
          ),
          actions: [_actions(context, stage, deferrable)],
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

  void _later(BuildContext context) {
    updates.dismiss();
    Navigator.of(context).pop();
  }

  /// "Mais tarde" à esquerda e a ação principal à direita, na mesma linha e com a mesma altura.
  Widget _actions(BuildContext context, UpdateStage stage, bool deferrable) {
    Widget later(String label) => OutlinedButton(onPressed: () => _later(context), child: _label(label));
    Widget main(String label, VoidCallback? onPressed) => FilledButton(onPressed: onPressed, child: _label(label));
    final buttons = switch (stage) {
      UpdateStage.downloading => [OutlinedButton(onPressed: updates.cancelDownload, child: _label('Cancelar download'))],
      _ when updates.busy || stage == UpdateStage.installing => [main('Aguarde…', null)],
      UpdateStage.awaitingPermission => [later('Cancelar'), main('Já autorizei', updates.continueInstall)],
      UpdateStage.readyToInstall => [if (deferrable) later('Fechar'), main('Abrir instalador', updates.continueInstall)],
      _ => [
        if (deferrable) later('Mais tarde'),
        main(stage == UpdateStage.failed ? 'Tentar novamente' : 'Instalar', updates.startUpdate),
      ],
    };
    return Row(
      children: [
        for (final (i, button) in buttons.indexed) ...[
          if (i > 0) const SizedBox(width: UwSpace.sm),
          Expanded(child: SizedBox(height: uwControlHeight, child: button)),
        ],
      ],
    );
  }

  Widget _label(String text) => FittedBox(fit: BoxFit.scaleDown, child: Text(text, maxLines: 1));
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
