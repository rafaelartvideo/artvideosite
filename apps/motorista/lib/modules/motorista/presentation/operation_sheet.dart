import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/media/photo_capture.dart' show maxVideoSeconds;
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/infrastructure/driver_api.dart' show videoExtension;
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

const _maxPhotos = 6;
const _maxVideos = 2;

/// Confirma coleta/entrega dos equipamentos do endereço, com fotos de evidência.
Future<void> showOperationSheet(BuildContext context, MotoristaController controller, List<Stop> stops) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => _OperationSheet(controller: controller, stops: stops),
  );
}

class _OperationSheet extends StatefulWidget {
  const _OperationSheet({required this.controller, required this.stops});
  final MotoristaController controller;
  final List<Stop> stops;

  @override
  State<_OperationSheet> createState() => _OperationSheetState();
}

class _OperationSheetState extends State<_OperationSheet> {
  late final Set<String> _selected = widget.stops.map((s) => s.id).toSet();
  final _recipient = TextEditingController();
  final _notes = TextEditingController();
  final List<String> _photos = [];
  String? _payment;
  bool _submitted = false;
  bool _capturing = false;

  @override
  void initState() {
    super.initState();
    final customer = widget.stops.map((s) => s.customerName).where((n) => n.isNotEmpty).firstOrNull;
    if (customer != null) _recipient.text = customer;
  }

  @override
  void dispose() {
    _recipient.dispose();
    _notes.dispose();
    if (!_submitted) widget.controller.discardTemporaryPhotos([..._photos, ?_payment]);
    super.dispose();
  }

  Future<void> _capture() async {
    if (_capturing || _photos.length >= _maxPhotos) return;
    setState(() => _capturing = true);
    final path = await widget.controller.capturePhoto();
    if (!mounted) return;
    setState(() {
      _capturing = false;
      if (path != null) _photos.add(path);
    });
  }

  bool get _needsPayment => widget.stops.any((s) => !s.isPickup && s.collectPayment && _selected.contains(s.id));

  Future<void> _capturePayment() async {
    if (_capturing) return;
    setState(() => _capturing = true);
    final path = await widget.controller.capturePhoto();
    if (!mounted) return;
    setState(() {
      _capturing = false;
      if (path == null) return;
      final previous = _payment;
      if (previous != null) widget.controller.discardTemporaryPhotos([previous]);
      _payment = path;
    });
  }

  void _view(String path) {
    final images = _photos.where((p) => videoExtension(p) == null).toList();
    openMediaViewer(
      context,
      [for (final image in images) MediaItem.image(FileImage(File(image)), title: 'Evidência')],
      initial: images.indexOf(path),
    );
  }

  int get _videoCount => _photos.where((p) => videoExtension(p) != null).length;

  Future<void> _captureVideo() async {
    if (_capturing || _photos.length >= _maxPhotos) return;
    if (_videoCount >= _maxVideos) return showMessage(context, 'No máximo $_maxVideos vídeos por confirmação.');
    setState(() => _capturing = true);
    final path = await widget.controller.captureVideo();
    if (!mounted) return;
    setState(() {
      _capturing = false;
      if (path != null) _photos.add(path);
    });
  }

  Future<void> _submit() async {
    final chosen = widget.stops.where((s) => _selected.contains(s.id)).toList();
    final c = widget.controller;
    if (chosen.isEmpty) return showMessage(context, 'Selecione ao menos um equipamento.');
    if (_photos.isEmpty) return showMessage(context, 'Tire ao menos uma foto ou grave um vídeo de evidência.');
    if (_recipient.text.trim().length < 2) return showMessage(context, 'Informe quem entregou ou recebeu.');
    if (_needsPayment && _payment == null) return showMessage(context, 'Fotografe o comprovante de pagamento.');
    _submitted = true;
    final navigator = Navigator.of(context);
    await c.confirmOperations(
      [for (final stop in chosen) StopConfirmation(stop, recipient: _recipient.text, notes: _notes.text)],
      List.of(_photos),
      paymentPhoto: _needsPayment ? _payment : null,
    );
    if (c.message.isEmpty || c.pendingCount > 0) {
      navigator.maybePop();
    } else {
      _submitted = false; // houve erro: mantém as fotos para tentar de novo
    }
  }

  @override
  Widget build(BuildContext context) {
    final pickups = widget.stops.where((s) => s.isPickup).length;
    final title = pickups == widget.stops.length
        ? 'Confirmar coleta'
        : pickups == 0
        ? 'Confirmar entrega'
        : 'Confirmar coleta e entrega';
    final bottom = MediaQuery.of(context).viewInsets.bottom;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + bottom),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(title, style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text(widget.stops.first.address, style: TextStyle(color: context.uw.muted, fontSize: 13)),
              const SizedBox(height: 12),
              for (final stop in widget.stops)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  value: _selected.contains(stop.id),
                  onChanged: (v) => setState(() => v == true ? _selected.add(stop.id) : _selected.remove(stop.id)),
                  title: Text(stopTitle(stop), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                  subtitle: Text(stop.equipment.label),
                ),
              const SizedBox(height: 8),
              TextField(
                controller: _recipient,
                textCapitalization: TextCapitalization.words,
                decoration: InputDecoration(
                  labelText: pickups == widget.stops.length ? 'Quem entregou o equipamento' : 'Quem recebeu o equipamento',
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _notes,
                maxLines: 2,
                decoration: const InputDecoration(labelText: 'Observações (opcional)'),
              ),
              const SizedBox(height: 12),
              Text('Fotos e vídeos de evidência (${_photos.length}/$_maxPhotos)', style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 8),
              SizedBox(
                height: 84,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  children: [
                    for (final path in _photos)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: Stack(
                          children: [
                            ClipRRect(
                              borderRadius: BorderRadius.circular(10),
                              child: videoExtension(path) != null
                                  ? Container(
                                      width: 84,
                                      height: 84,
                                      color: Colors.black87,
                                      child: const Icon(Icons.play_circle_outline_rounded, color: Colors.white, size: 36),
                                    )
                                  : GestureDetector(
                                      onTap: () => _view(path),
                                      child: Image.file(File(path), width: 84, height: 84, fit: BoxFit.cover, cacheWidth: 240),
                                    ),
                            ),
                            Positioned(
                              top: 2,
                              right: 2,
                              child: InkWell(
                                onTap: () {
                                  widget.controller.discardTemporaryPhotos([path]);
                                  setState(() => _photos.remove(path));
                                },
                                child: const CircleAvatar(radius: 11, backgroundColor: Colors.black54, child: Icon(Icons.close_rounded, size: 14, color: Colors.white)),
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (_photos.length < _maxPhotos)
                      InkWell(
                        onTap: _capture,
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          width: 84,
                          height: 84,
                          decoration: BoxDecoration(
                            color: context.scheme.surfaceContainerHighest,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: _capturing
                              ? const Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)))
                              : Icon(Icons.add_a_photo_outlined, color: context.scheme.primary),
                        ),
                      ),
                    if (_photos.length < _maxPhotos && _videoCount < _maxVideos)
                      Padding(
                        padding: const EdgeInsets.only(left: 8),
                        child: Tooltip(
                          message: 'Gravar vídeo (até $maxVideoSeconds s)',
                          child: InkWell(
                            onTap: _captureVideo,
                            borderRadius: BorderRadius.circular(10),
                            child: Container(
                              width: 84,
                              height: 84,
                              decoration: BoxDecoration(
                                color: context.scheme.surfaceContainerHighest,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(Icons.videocam_outlined, color: context.scheme.primary),
                                  Text('até $maxVideoSeconds s', style: TextStyle(fontSize: 11, color: context.uw.muted)),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              if (_needsPayment) ...[
                const SizedBox(height: 12),
                const Text('Pagamento na entrega', style: TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 8),
                ActionButton(
                  style: ActionStyle.outlined,
                  label: _payment == null ? 'Fotografar comprovante de pagamento' : 'Comprovante registrado · trocar',
                  icon: _payment == null ? Icons.receipt_long_outlined : Icons.check_circle_rounded,
                  onPressed: _capturing ? null : _capturePayment,
                ),
              ],
              const SizedBox(height: 16),
              ListenableBuilder(
                listenable: widget.controller,
                builder: (_, _) => ActionButton(
                  label: 'Confirmar',
                  icon: Icons.check_rounded,
                  loading: widget.controller.busy,
                  loadingLabel: 'Registrando...',
                  onPressed: _submit,
                ),
              ),
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Registramos a hora do aparelho e a sua localização. Sem internet, o envio é feito depois, automaticamente.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: context.uw.muted, fontSize: 12),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
