import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/incident.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// Ocorrências de um equipamento: o histórico e um novo registro.
Future<void> showIncidentSheet(BuildContext context, MotoristaController controller, Stop stop) =>
    showUwSheet<void>(context, builder: (_) => _IncidentSheet(controller: controller, stop: stop));

class _IncidentSheet extends StatefulWidget {
  const _IncidentSheet({required this.controller, required this.stop});
  final MotoristaController controller;
  final Stop stop;

  @override
  State<_IncidentSheet> createState() => _IncidentSheetState();
}

class _IncidentSheetState extends State<_IncidentSheet> {
  String _category = 'absent';
  final _description = TextEditingController();
  String _error = '';

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _error = '');
    final error = await widget.controller.reportIncident(widget.stop, _category, _description.text);
    if (!mounted) return;
    if (error != null) return setState(() => _error = error);
    _description.clear();
    setState(() {});
    messenger.showSnackBar(const SnackBar(content: Text('Ocorrência registrada.')));
    await Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final stop = widget.stop;
    final canReport = !stop.closed;
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) {
        final previous = c.incidentsOf(stop.id);
        return UwSheetBody(
          title: 'Ocorrências',
          header: Text('${stop.orderLabel} · ${stop.equipment.label}', style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
          footer: !canReport
              ? null
              : Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_error.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: UwSpace.sm),
                        child: InfoBanner(icon: Icons.error_outline_rounded, color: context.uw.danger, text: _error),
                      ),
                    ActionButton(
                      label: 'Registrar ocorrência',
                      icon: Icons.report_problem_outlined,
                      loading: c.busy,
                      loadingLabel: 'Registrando...',
                      onPressed: _description.text.trim().isEmpty ? null : _send,
                    ),
                  ],
                ),
          children: [
            for (final incident in previous) _IncidentTile(incident: incident),
            if (previous.isEmpty && !canReport) Text('Nenhuma ocorrência registrada.', style: TextStyle(color: context.uw.muted)),
            if (canReport) ...[
              UwDropdown<String>(
                label: 'Tipo',
                value: _category,
                options: incidentCategories,
                onChanged: (v) => setState(() => _category = v),
              ),
              const SizedBox(height: UwSpace.md),
              UwTextField(
                label: 'O que aconteceu',
                controller: _description,
                maxLines: 3,
                maxLength: 500,
                textCapitalization: TextCapitalization.sentences,
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: UwSpace.sm),
              Text(
                'Registrar uma ocorrência não conclui nem cancela o equipamento.',
                style: context.text.bodySmall?.copyWith(color: context.uw.muted),
              ),
            ],
          ],
        );
      },
    );
  }
}

class _IncidentTile extends StatelessWidget {
  const _IncidentTile({required this.incident});
  final Incident incident;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: UwSpace.sm),
    child: Card(
      child: Padding(
        padding: const EdgeInsets.all(UwSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: UwSpace.sm,
              runSpacing: UwSpace.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(incident.categoryLabel, style: const TextStyle(fontWeight: FontWeight.w700)),
                StatusPill(incident.open ? 'Em aberto' : 'Resolvida', color: incident.open ? context.uw.warning : context.uw.success),
              ],
            ),
            const SizedBox(height: UwSpace.xs),
            Text(incident.description),
            Text(formatDateTime(incident.createdAt), style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
            if (incident.resolution.isNotEmpty) Text('Resolução: ${incident.resolution}', style: context.text.bodySmall),
          ],
        ),
      ),
    ),
  );
}
