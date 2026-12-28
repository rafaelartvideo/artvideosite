import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/presentation/attachment_actions.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/attachment_field.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

const maxEvidences = 6;
const maxEvidenceVideos = 2;

/// Confirma a coleta ou a entrega de UM equipamento, com as evidências dele.
Future<void> showOperationSheet(BuildContext context, MotoristaController controller, Stop stop) =>
    showUwSheet<void>(context, builder: (_) => OperationSheet(controller: controller, stop: stop));

class OperationSheet extends StatefulWidget {
  const OperationSheet({super.key, required this.controller, required this.stop});
  final MotoristaController controller;
  final Stop stop;

  @override
  State<OperationSheet> createState() => _OperationSheetState();
}

class _OperationSheetState extends State<OperationSheet> {
  final _recipient = TextEditingController();
  final _notes = TextEditingController();
  final List<Attachment> _evidences = [];
  final List<Attachment> _payment = [];
  String _error = '';
  bool _submitted = false;
  bool _picking = false;

  Stop get _stop => widget.stop;
  bool get _needsPayment => !_stop.isPickup && _stop.collectPayment;

  @override
  void initState() {
    super.initState();
    _recipient.text = _stop.customerName;
  }

  @override
  void dispose() {
    _recipient.dispose();
    _notes.dispose();
    if (!_submitted) widget.controller.discardTemporaryPhotos([for (final a in [..._evidences, ..._payment]) a.path]);
    super.dispose();
  }

  Future<void> _add(List<Attachment> into, int max, Future<List<Attachment>> Function() pick) async {
    if (_picking) return;
    setState(() {
      _picking = true;
      _error = '';
    });
    final picked = await pick();
    final refused = <String>[];
    var problem = widget.controller.mediaError;
    for (final item in picked) {
      final videos = into.where((a) => a.isVideo).length;
      if (!mounted || into.length >= max) {
        refused.add(item.path);
      } else if (item.isVideo && videos >= maxEvidenceVideos) {
        refused.add(item.path);
        problem = 'No máximo $maxEvidenceVideos vídeos por confirmação.';
      } else {
        into.add(item);
      }
    }
    await widget.controller.discardTemporaryPhotos(refused);
    if (!mounted) return;
    setState(() {
      _picking = false;
      _error = problem;
    });
  }

  void _remove(List<Attachment> from, Attachment item) {
    widget.controller.discardTemporaryPhotos([item.path]);
    setState(() => from.remove(item));
  }

  List<String> get _missing => [
    if (_recipient.text.trim().length < 2) _stop.isPickup ? 'quem entregou' : 'quem recebeu',
    if (_evidences.isEmpty) 'uma foto ou vídeo',
    if (_needsPayment && _payment.isEmpty) 'o comprovante de pagamento',
  ];

  Future<void> _submit() async {
    final c = widget.controller;
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final what = _stop.isPickup ? 'Coleta' : 'Entrega';
    setState(() => _error = '');
    _submitted = true;
    final error = await c.confirmOperations(
      [StopConfirmation(_stop, recipient: _recipient.text, notes: _notes.text)],
      [for (final a in _evidences) a.path],
      paymentPhoto: _payment.isEmpty ? null : _payment.first.path,
    );
    if (error != null) {
      // Mantém o preenchimento e os arquivos para tentar de novo.
      _submitted = false;
      if (mounted) setState(() => _error = error);
      return;
    }
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          c.online
              ? '$what registrada. Enviando as evidências.'
              : '$what guardada no aparelho. Será enviada quando houver internet.',
        ),
      ),
    );
    if (mounted) await navigator.maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final missing = _missing;
    final what = _stop.isPickup ? 'coleta' : 'entrega';
    final tone = _stop.isPickup ? context.uw.pickup : context.uw.delivery;
    return UwSheetBody(
      title: 'Confirmar $what',
      footer: ListenableBuilder(
        listenable: c,
        builder: (_, _) => Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_error.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: UwSpace.sm),
                child: InfoBanner(icon: Icons.error_outline_rounded, color: context.uw.danger, text: _error),
              )
            else if (missing.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: UwSpace.sm),
                child: Text(
                  'Falta: ${missing.join(', ')}.',
                  textAlign: TextAlign.center,
                  style: context.text.bodySmall?.copyWith(color: context.uw.muted),
                ),
              ),
            ActionButton(
              tone: tone,
              label: 'Confirmar $what',
              icon: Icons.check_rounded,
              loading: c.busy,
              loadingLabel: 'Registrando...',
              onPressed: missing.isEmpty && !_picking ? _submit : null,
            ),
          ],
        ),
      ),
      children: [
        Wrap(
          spacing: UwSpace.sm,
          runSpacing: UwSpace.xs,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            OperationTag(pickup: _stop.isPickup),
            Text(_stop.orderLabel, style: const TextStyle(fontWeight: FontWeight.w800)),
          ],
        ),
        const SizedBox(height: UwSpace.sm),
        UwInfoGrid([
          ('Equipamento', _stop.equipment.type),
          ('Marca', _stop.equipment.brand),
          ('Modelo', _stop.equipment.model),
          ('Cliente', _stop.customerName),
          if (_stop.address.isNotEmpty) ('Endereço', _stop.address),
        ]),
        const SizedBox(height: UwSpace.lg),
        UwTextField(
          label: _stop.isPickup ? 'Quem entregou o equipamento' : 'Quem recebeu o equipamento',
          controller: _recipient,
          textCapitalization: TextCapitalization.words,
          onChanged: (_) => setState(() {}),
        ),
        const SizedBox(height: UwSpace.md),
        UwTextField(label: 'Observações (opcional)', controller: _notes, maxLines: 3, maxLength: 500),
        const SizedBox(height: UwSpace.lg),
        AttachmentField(
          label: 'Evidências',
          hint: 'Fotos ou vídeos de até $maxVideoSeconds segundos.',
          items: _evidences,
          max: maxEvidences,
          busy: _picking,
          onCamera: () => _add(_evidences, maxEvidences, () => fromCamera(context, c, videos: true)),
          onAttach: () => _add(
            _evidences,
            maxEvidences,
            () => fromFiles(context, c, videos: true, limit: maxEvidences - _evidences.length),
          ),
          onRemove: (a) => _remove(_evidences, a),
        ),
        if (_needsPayment) ...[
          const SizedBox(height: UwSpace.lg),
          AttachmentField(
            label: 'Comprovante de pagamento',
            hint: 'Obrigatório: esta entrega tem pagamento no ato.',
            items: _payment,
            max: 1,
            busy: _picking,
            onCamera: () => _add(_payment, 1, () => fromCamera(context, c, videos: false)),
            onAttach: () => _add(_payment, 1, () => fromFiles(context, c, videos: false, limit: 1)),
            onRemove: (a) => _remove(_payment, a),
          ),
        ],
        const SizedBox(height: UwSpace.md),
        Text(
          'Registramos a hora do aparelho e a sua localização. Sem internet, o envio é feito depois, automaticamente.',
          style: context.text.bodySmall?.copyWith(color: context.uw.muted),
        ),
      ],
    );
  }
}
