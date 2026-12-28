import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/network/connection.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

String _failureText(MotoristaController c) => c.failedOps.isNotEmpty
    ? '${c.failedOps.length} registro(s) recusado(s) pelo servidor. Veja em Ajustes (engrenagem).'
    : switch (c.link.problem) {
        LinkProblem.timeout => 'O servidor demorou a responder. Vamos tentar de novo.',
        LinkProblem.server => 'Falha de comunicação com o servidor. Vamos tentar de novo.',
        _ => 'Não foi possível sincronizar a jornada.',
      };

/// Situação da sincronização no cabeçalho: um ícone, com a quantidade quando há envio pendente.
class SyncIndicator extends StatelessWidget {
  const SyncIndicator({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final state = c.syncState;
    final (icon, color, label) = switch (state) {
      SyncState.synced => (Icons.cloud_done_outlined, context.uw.success, 'Sincronizado'),
      SyncState.syncing => (Icons.cloud_sync_outlined, context.scheme.primary, 'Sincronizando'),
      SyncState.pending => (Icons.cloud_upload_outlined, context.uw.warning, 'Envios pendentes: ${c.pendingCount}'),
      SyncState.noInternet => (Icons.cloud_off_rounded, context.uw.warning, 'Sem internet'),
      SyncState.failure => (Icons.sync_problem_rounded, context.uw.danger, 'Falha de comunicação'),
    };
    return IconButton(
      tooltip: label,
      onPressed: c.retrySync,
      icon: Badge(
        isLabelVisible: c.pendingCount > 0,
        label: Text('${c.pendingCount}'),
        backgroundColor: context.uw.warning,
        child: AnimatedSwitcher(
          duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 200),
          child: Icon(icon, key: ValueKey(state), color: color),
        ),
      ),
    );
  }
}

/// Aviso compacto no topo das telas. Some sozinho quando a conexão volta.
class SyncBanners extends StatelessWidget {
  const SyncBanners({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final pending = c.pendingCount == 1 ? '1 registro aguardando envio.' : '${c.pendingCount} registros aguardando envio.';
    final banner = switch (c.syncState) {
      SyncState.synced || SyncState.syncing => null,
      SyncState.noInternet => InfoBanner(
        icon: Icons.cloud_off_rounded,
        text: c.pendingCount > 0 ? 'Sem internet. $pending' : 'Sem internet. Os registros ficam guardados no aparelho.',
      ),
      SyncState.pending => InfoBanner(
        icon: Icons.cloud_upload_outlined,
        text: pending,
        action: _action(c.drainOutbox, 'Enviar agora'),
      ),
      SyncState.failure => InfoBanner(
        icon: Icons.sync_problem_rounded,
        color: context.uw.danger,
        text: c.pendingCount > 0 ? '${_failureText(c)} $pending' : _failureText(c),
        action: c.failedOps.isNotEmpty ? null : _action(c.retrySync, 'Tentar novamente'),
      ),
    };
    if (banner == null) return const SizedBox.shrink();
    return Padding(padding: const EdgeInsets.only(bottom: UwSpace.sm), child: banner);
  }

  Widget _action(Future<void> Function() run, String label) => TextButton(
    style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(48, 40)),
    onPressed: run,
    child: Text(label),
  );
}
