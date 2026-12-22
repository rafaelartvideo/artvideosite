import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/core/updates/update_manifest.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';
import 'package:motorista_union/shared/widgets/update_dialog.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Configurações → Sobre o aplicativo: versão instalada, verificação manual de atualização,
/// novidades da versão instalada e histórico de versões publicadas.
class AboutPage extends StatelessWidget {
  const AboutPage({super.key});

  @override
  Widget build(BuildContext context) {
    final updates = AppScope.of(context).updates;
    return Scaffold(
      appBar: AppBar(title: const Text('Sobre o aplicativo')),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: updates,
          builder: (context, _) => ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Center(child: UnionFullLogo(width: 240)),
              const SizedBox(height: 16),
              Center(
                child: Text(
                  'Versão ${updates.installedVersion} (build ${updates.installedBuild})',
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                ),
              ),
              const SizedBox(height: 16),
              _UpdateCard(updates: updates),
              if (updates.installedChanges.isNotEmpty) ...[
                const SizedBox(height: 12),
                SectionCard(
                  title: 'Novidades desta versão',
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [for (final c in updates.installedChanges) _Bullet(c)],
                  ),
                ),
              ],
              const SizedBox(height: 12),
              SectionCard(
                title: 'Histórico de versões',
                child: updates.history.isEmpty
                    ? Text(
                        'O histórico aparece quando o aplicativo consegue consultar as publicações.',
                        style: TextStyle(color: context.uw.muted, fontSize: 13),
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [for (final e in updates.history) _HistoryTile(entry: e, installed: e.build == updates.installedBuild)],
                      ),
              ),
              const SizedBox(height: 12),
              Center(child: Text(appName, style: TextStyle(color: context.uw.muted, fontSize: 12))),
            ],
          ),
        ),
      ),
    );
  }
}

class _UpdateCard extends StatefulWidget {
  const _UpdateCard({required this.updates});
  final UpdateController updates;

  @override
  State<_UpdateCard> createState() => _UpdateCardState();
}

class _UpdateCardState extends State<_UpdateCard> {
  String? _result;

  Future<void> _check() async {
    final result = await widget.updates.check(manual: true);
    if (!mounted) return;
    setState(() {
      _result = switch (result) {
        UpdateCheckResult.available => null,
        UpdateCheckResult.upToDate => 'Você está na versão mais recente.',
        UpdateCheckResult.failed => widget.updates.error.isNotEmpty ? widget.updates.error : 'Não foi possível consultar as atualizações.',
      };
    });
    if (result == UpdateCheckResult.available && mounted) await showUpdateDialog(context, widget.updates);
  }

  @override
  Widget build(BuildContext context) {
    final updates = widget.updates;
    final entry = updates.available;
    return SectionCard(
      title: 'Atualizações',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (entry != null) ...[
            Text(
              'Nova versão ${entry.version} (build ${entry.build}) disponível.',
              style: TextStyle(color: context.scheme.primary, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            FilledButton.icon(
              onPressed: () => showUpdateDialog(context, updates),
              icon: const Icon(Icons.system_update_rounded, size: 18),
              label: const Text('Ver atualização'),
            ),
            const SizedBox(height: 8),
          ] else if (_result != null) ...[
            Text(_result!, style: TextStyle(color: context.uw.muted)),
            const SizedBox(height: 8),
          ],
          OutlinedButton.icon(
            onPressed: updates.stage == UpdateStage.checking ? null : _check,
            icon: updates.stage == UpdateStage.checking
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.refresh_rounded, size: 18),
            label: const Text('Verificar atualizações'),
          ),
        ],
      ),
    );
  }
}

class _HistoryTile extends StatelessWidget {
  const _HistoryTile({required this.entry, required this.installed});
  final ReleaseEntry entry;
  final bool installed;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Text('${entry.version} (build ${entry.build})', style: const TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(width: 8),
            if (installed) const StatusPill('Instalada'),
            const Spacer(),
            Text(formatDate(entry.publishedAt), style: TextStyle(color: context.uw.muted, fontSize: 12)),
          ],
        ),
        for (final c in entry.changes) _Bullet(c),
      ],
    ),
  );
}

class _Bullet extends StatelessWidget {
  const _Bullet(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 3),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [const Text('•  '), Expanded(child: Text(text))],
    ),
  );
}
