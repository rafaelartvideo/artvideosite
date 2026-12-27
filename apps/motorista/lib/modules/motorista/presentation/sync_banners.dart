import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Faixa que resume conexão e sincronização no topo das telas.
class SyncBanners extends StatelessWidget {
  const SyncBanners({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final children = <Widget>[
      if (!c.online)
        const InfoBanner(
          icon: Icons.cloud_off_rounded,
          text: 'Sem internet. Você pode continuar: os registros ficam guardados e são enviados depois.',
        ),
      if (c.pendingCount > 0)
        InfoBanner(
          icon: Icons.sync_rounded,
          text: c.pendingCount == 1 ? '1 registro aguardando envio.' : '${c.pendingCount} registros aguardando envio.',
          action: c.online
              ? TextButton(onPressed: c.drainOutbox, child: const Text('Enviar agora'))
              : null,
        ),
      if (c.failedOps.isNotEmpty)
        InfoBanner(
          icon: Icons.error_outline_rounded,
          color: context.uw.danger,
          text: '${c.failedOps.length} registro(s) recusado(s) pelo servidor. Veja em Ajustes (engrenagem).',
        ),
    ];
    if (children.isEmpty) return const SizedBox.shrink();
    return Column(
      children: [for (final child in children) Padding(padding: const EdgeInsets.only(bottom: 8), child: child)],
    );
  }
}
