import 'dart:async';

import 'package:intl/intl.dart' show NumberFormat;
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';

import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/confirm_draft.dart';
import 'package:motorista_union/modules/motorista/domain/delivery_payment.dart';
import 'package:motorista_union/modules/motorista/presentation/delivery_payment_card.dart';
import 'package:motorista_union/shared/formatters/money_input.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/presentation/attachment_actions.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/attachment_field.dart';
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
  final _recipientKey = GlobalKey();
  final _evidenceKey = GlobalKey();
  final _paymentKey = GlobalKey();
  final List<Attachment> _evidences = [];
  final List<Attachment> _payment = [];
  Timer? _autosave;
  String _error = '';
  bool _submitted = false;
  bool _picking = false;

  /// Os avisos de campo obrigatório só aparecem depois de tentar confirmar.
  bool _tried = false;
  bool _restored = false;

  /// Só depois de ler o rascunho: antes disso, gravar apagaria o que estava guardado.
  bool _ready = false;

  MotoristaController get _c => widget.controller;
  Stop get _stop => widget.stop;
  bool get _needsPayment => !_stop.isPickup && _stop.collectPayment;

  /// Recebimento informado. Sem edição, o valor segue o autorizado para a condição escolhida.
  final _amount = TextEditingController();
  String _methodId = '';
  PaymentCondition _condition = PaymentCondition.normal;
  int _installments = 1;
  bool _amountEdited = false;
  bool _requestConfirmation = false;
  String _confirmationReason = '';
  final _confirmationDetail = TextEditingController();

  List<PaymentMethod> get _methods => _c.journey?.paymentMethods ?? const [];
  PaymentMethod? get _method => _methods.where((m) => m.id == _methodId).firstOrNull;

  void _suggestAmount() {
    final value = _condition == PaymentCondition.cash ? _stop.paymentCashAmount : _stop.paymentAmount;
    _amount.text = value == null ? '' : NumberFormat('#,##0.00', 'pt_BR').format(value);
    _amountEdited = false;
  }

  DeliveryPayment? get _paymentInfo {
    final method = _method;
    if (method == null) return null;
    return DeliveryPayment(
      method: method,
      amount: _requestConfirmation ? (parseBrl(_amount.text) ?? 0) : deliveryReceivedAmount(_stop, method, _condition, parseBrl(_amount.text) ?? 0),
      requestConfirmation: _requestConfirmation,
      confirmationReason: _confirmationReason,
      confirmationDetail: _confirmationDetail.text,
      condition: _condition,
      installments: _installments.clamp(1, installmentLimit(_stop, method, _condition)),
    );
  }

  String get _paymentProblem {
    final problem = paymentError(_stop, _paymentInfo);
    if (problem != null) return problem;
    return !_requestConfirmation && _payment.isEmpty ? 'Anexe o comprovante de pagamento.' : '';
  }

  /// Aplica uma escolha do card e guarda o rascunho.
  void _choose(VoidCallback change) {
    setState(change);
    _save();
  }

  @override
  void initState() {
    super.initState();
    _recipient.text = _stop.customerName;
    if (_methods.length == 1) _methodId = _methods.single.id;
    _suggestAmount();
    _restore();
  }

  Future<void> _restore() async {
    final draft = await _c.readDraft(_stop);
    if (!mounted) return;
    setState(() {
      _ready = true;
      if (draft == null) return;
      _restored = true;
      _recipient.text = draft.recipient;
      _notes.text = draft.notes;
      _evidences.addAll([for (final f in draft.evidences) Attachment(f.path, duration: f.duration)]);
      _payment.addAll([for (final f in draft.payment) Attachment(f.path, duration: f.duration)]);
      if (draft.methodId.isNotEmpty) _methodId = draft.methodId;
      _condition = draft.condition == 'cash' && _stop.paymentCashAmount != null ? PaymentCondition.cash : PaymentCondition.normal;
      _installments = draft.installments;
      _requestConfirmation = draft.requestConfirmation && _stop.paymentAmount != null;
      _confirmationReason = confirmationReasons.containsKey(draft.confirmationReason) ? draft.confirmationReason : '';
      _confirmationDetail.text = draft.confirmationDetail;
      _suggestAmount();
      if (draft.amountText != null && (_requestConfirmation || (_condition == PaymentCondition.normal && !(_method?.allowsInstallments ?? false)))) {
        _amount.text = draft.amountText!;
        _amountEdited = true;
      }
    });
  }

  ConfirmDraft get _draft => ConfirmDraft(
    recipient: _recipient.text,
    notes: _notes.text,
    evidences: [for (final a in _evidences) DraftFile(a.path, duration: a.duration)],
    payment: [for (final a in _payment) DraftFile(a.path, duration: a.duration)],
    methodId: _methods.length == 1 ? '' : _methodId,
    condition: _condition.name,
    installments: _installments,
    amountText: _amountEdited ? _amount.text : null,
    requestConfirmation: _requestConfirmation,
    confirmationReason: _confirmationReason,
    confirmationDetail: _confirmationDetail.text,
  );

  void _save() {
    _autosave?.cancel();
    _autosave = null;
    if (_ready && !_submitted) unawaited(_c.saveDraft(_stop, _draft));
  }

  void _typed(String _) {
    _autosave?.cancel();
    _autosave = Timer(const Duration(milliseconds: 500), _save);
    setState(() {});
  }

  @override
  void dispose() {
    // Fechar o modal não descarta o que foi preenchido.
    _save();
    _recipient.dispose();
    _amount.dispose();
    _confirmationDetail.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _discard() async {
    await _c.discardDraft(_stop);
    if (!mounted) return;
    setState(() {
      _restored = false;
      _tried = false;
      _recipient.text = _stop.customerName;
      _notes.clear();
      _evidences.clear();
      _payment.clear();
      _requestConfirmation = false;
      _confirmationReason = '';
      _confirmationDetail.clear();
      _methodId = _methods.length == 1 ? _methods.single.id : '';
      _condition = PaymentCondition.normal;
      _installments = 1;
      _suggestAmount();
    });
  }

  Future<void> _add(List<Attachment> into, int max, {bool? camera}) async {
    if (_picking) return;
    camera ??= await showUwChoice<bool>(
      context,
      title: into == _payment ? 'Comprovante de pagamento' : 'Adicionar evidência',
      options: const [
        (value: true, icon: Icons.photo_camera_outlined, label: 'Câmera', hint: ''),
        (value: false, icon: Icons.attach_file_rounded, label: 'Anexar', hint: 'Galeria ou arquivos'),
      ],
    );
    if (camera == null || !mounted) return;
    setState(() {
      _picking = true;
      _error = '';
    });
    final videos = into == _evidences;
    final picked = camera
        ? await fromCamera(context, _c, videos: videos)
        : await fromFiles(context, _c, videos: videos, limit: max - into.length);
    final refused = <String>[];
    var problem = _c.mediaError;
    for (final item in picked) {
      final count = into.where((a) => a.isVideo).length;
      if (!mounted || into.length >= max) {
        refused.add(item.path);
      } else if (item.isVideo && count >= maxEvidenceVideos) {
        refused.add(item.path);
        problem = 'No máximo $maxEvidenceVideos vídeos por confirmação.';
      } else {
        into.add(Attachment(_c.drafts.keep(_stop.id, item.path), duration: item.duration));
      }
    }
    await _c.discardTemporaryPhotos(refused);
    if (!mounted) return;
    setState(() {
      _picking = false;
      _error = problem;
    });
    _save();
  }

  void _remove(List<Attachment> from, Attachment item) {
    _c.discardTemporaryPhotos([item.path]);
    setState(() => from.remove(item));
    _save();
  }

  bool get _noRecipient => _recipient.text.trim().length < 2;

  Future<void> _submit() async {
    final missing = _noRecipient
        ? _recipientKey
        : _needsPayment && _paymentProblem.isNotEmpty
        ? _paymentKey
        : _stop.requiresEvidence && _evidences.isEmpty
        ? _evidenceKey
        : null;
    if (missing != null) {
      setState(() => _tried = true);
      final at = missing.currentContext;
      if (at != null) await Scrollable.ensureVisible(at, alignment: 0.1);
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final what = _stop.operationLabel;
    final done = _stop.isService ? 'registrado' : 'registrada';
    final kept = _stop.isService ? 'guardado no aparelho. Será enviado' : 'guardada no aparelho. Será enviada';
    setState(() => _error = '');
    _autosave?.cancel();
    _submitted = true;
    final error = await _c.confirmOperations(
      [StopConfirmation(_stop, recipient: _recipient.text, notes: _notes.text, payment: _paymentInfo)],
      [for (final a in _evidences) a.path],
      paymentPhotos: [for (final a in _payment) a.path],
    );
    if (error != null) {
      // Mantém o preenchimento e os arquivos para tentar de novo.
      _submitted = false;
      _save();
      if (mounted) setState(() => _error = error);
      return;
    }
    showFeedback(
      messenger,
      _c.online
          ? '$what $done.${_evidences.isEmpty ? '' : ' Enviando as evidências.'}'
          : '$what $kept quando houver internet.',
      _c.online ? FeedbackTone.success : FeedbackTone.warning,
    );
    if (mounted) await navigator.maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final pickup = _stop.isPickup;
    final what = _stop.operationLabel.toLowerCase();
    final of = _stop.isService ? 'do' : 'da';
    final tone = pickup ? context.uw.pickup : context.uw.delivery;
    final fill = pickup ? context.uw.pickupFill : context.uw.deliveryFill;
    final point = _stop.latitude != null && _stop.longitude != null;
    return UwSheetBody(
      title: 'Confirmar $what',
      leading: Icon(Icons.local_shipping_outlined, color: tone, size: 26),
      trailing: OperationTag(pickup: pickup, service: _stop.isService),
      footer: ListenableBuilder(
        listenable: _c,
        builder: (context, _) => Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_error.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: UwSpace.sm),
                child: InfoBanner(icon: Icons.error_outline_rounded, color: context.uw.danger, text: _error),
              ),
            FilledButton(
              onPressed: _c.busy || _picking || !_ready ? null : _submit,
              style: FilledButton.styleFrom(backgroundColor: fill, foregroundColor: Colors.white),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  _c.busy
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.check_circle_rounded, size: 20),
                  const SizedBox(width: UwSpace.sm),
                  Flexible(child: Text(_c.busy ? 'Registrando...' : 'Confirmar $what', overflow: TextOverflow.ellipsis)),
                ],
              ),
            ),
          ],
        ),
      ),
      children: [
        _EquipmentSummary(controller: _c, stop: _stop),
        if (_restored)
          Row(
            children: [
              Expanded(
                child: Text('Rascunho recuperado.', style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
              ),
              TextButton(onPressed: _discard, child: const Text('Descartar')),
            ],
          ),
        const SizedBox(height: UwSpace.sm),
        _InfoRow(icon: Icons.person_outline_rounded, label: 'Cliente', value: _stop.customerName),
        const Divider(height: UwSpace.lg),
        _InfoRow(
          icon: Icons.location_on_outlined,
          label: 'Endereço',
          value: _stop.address,
          trailing: _stop.address.isEmpty && !point
              ? null
              : IconButton.outlined(
                  tooltip: 'Navegar',
                  style: IconButton.styleFrom(
                    foregroundColor: context.scheme.primary,
                    side: BorderSide(color: context.scheme.primary),
                    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(10))),
                  ),
                  icon: const Icon(Icons.navigation_rounded),
                  onPressed: () => openMaps(context, _stop.address, latitude: _stop.latitude, longitude: _stop.longitude),
                ),
        ),
        const Divider(height: UwSpace.lg),
        _Block(
          key: _recipientKey,
          icon: Icons.person_outline_rounded,
          label: pickup ? 'Quem entregou o equipamento' : 'Quem recebeu o equipamento',
          required: true,
          error: _tried && _noRecipient ? 'Informe o nome.' : '',
          child: Semantics(
            label: pickup ? 'Quem entregou o equipamento' : 'Quem recebeu o equipamento',
            child: TextField(
              onTapOutside: dismissInputOnTapOutside,
              controller: _recipient,
              textCapitalization: TextCapitalization.words,
              onChanged: _typed,
            ),
          ),
        ),
        const SizedBox(height: UwSpace.md),
        if (_needsPayment) ...[
          DeliveryPaymentCard(
            key: _paymentKey,
            stop: _stop,
            methods: _methods,
            method: _method,
            condition: _condition,
            installments: _installments,
            amount: _amount,
            onMethod: (id) => _choose(() {
              final wasCredit = _method?.allowsInstallments ?? false;
              _methodId = id;
              if (wasCredit || (_method?.allowsInstallments ?? false)) {
                _installments = 1;
                _suggestAmount();
              }
            }),
            onCondition: (value) => _choose(() {
              _condition = value;
              _installments = 1;
              _suggestAmount();
            }),
            onInstallments: (value) => _choose(() => _installments = value),
            onAmount: (value) {
              _amountEdited = true;
              _typed(value);
            },
            requestConfirmation: _requestConfirmation,
            confirmationReason: _confirmationReason,
            confirmationDetail: _confirmationDetail,
            onRequestConfirmation: (value) => _choose(() {
              _requestConfirmation = value;
              if (!value) _suggestAmount();
            }),
            onConfirmationReason: (value) => _choose(() => _confirmationReason = value),
            onConfirmationDetail: _typed,
            error: _tried ? _paymentProblem : '',

            proof: _payment.isEmpty
                ? Row(
                    children: [
                      Expanded(
                        child: ActionButton(
                          style: ActionStyle.outlined,
                          onPressed: _picking ? null : () => _add(_payment, maxEvidences, camera: true),
                          icon: Icons.photo_camera_outlined,
                          label: 'Tirar foto',
                        ),
                      ),
                      const SizedBox(width: UwSpace.sm),
                      Expanded(
                        child: ActionButton(
                          style: ActionStyle.outlined,
                          onPressed: _picking ? null : () => _add(_payment, maxEvidences, camera: false),
                          icon: Icons.attach_file_rounded,
                          label: 'Anexar',
                        ),
                      ),
                    ],
                  )
                : EvidenceRow(
                    label: 'Comprovante de pagamento',
                    addLabel: 'Adicionar comprovante',
                    items: _payment,
                    max: maxEvidences,
                    busy: _picking,
                    onAdd: () => _add(_payment, maxEvidences),
                    onRemove: (a) => _remove(_payment, a),
                  ),
          ),
          const SizedBox(height: UwSpace.md),
        ],
        _Block(
          key: _evidenceKey,
          icon: Icons.photo_camera_outlined,
          label: 'Evidência $of $what',
          required: _stop.requiresEvidence,
          optional: !_stop.requiresEvidence,
          error: _tried && _stop.requiresEvidence && _evidences.isEmpty ? 'Adicione uma foto ou vídeo.' : '',
          child: EvidenceRow(
            label: 'Evidência $of $what',
            addLabel: 'Adicionar\nfoto ou vídeo',
            items: _evidences,
            max: maxEvidences,
            busy: _picking,
            onAdd: () => _add(_evidences, maxEvidences),
            onRemove: (a) => _remove(_evidences, a),
          ),
        ),
        const SizedBox(height: UwSpace.md),
        _Block(
          icon: Icons.sticky_note_2_outlined,
          label: 'Observações',
          optional: true,
          child: Semantics(
            label: 'Observações (opcional)',
            child: TextField(
              onTapOutside: dismissInputOnTapOutside,
              controller: _notes,
              minLines: 2,
              maxLines: 4,
              maxLength: 500,
              onChanged: _typed,
              decoration: const InputDecoration(hintText: 'Adicionar uma observação...', counterText: ''),
            ),
          ),
        ),
      ],
    );
  }
}

/// Foto da etiqueta, OS, equipamento, modelo e série (quando o servidor informa).
class _EquipmentSummary extends StatelessWidget {
  const _EquipmentSummary({required this.controller, required this.stop});
  final MotoristaController controller;
  final Stop stop;

  @override
  Widget build(BuildContext context) {
    final equipment = stop.equipment;
    final name = [equipment.type, equipment.brand].where((e) => e.isNotEmpty).join(' ');
    final muted = context.text.bodySmall?.copyWith(fontSize: 13);
    return Container(
      padding: const EdgeInsets.all(UwSpace.md),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(uwRadius),
        border: Border.all(color: context.scheme.outlineVariant),
      ),
      child: Row(
        children: [
          LabelThumb(file: controller.labelFile(stop), size: 80, title: stop.orderLabel),
          const SizedBox(width: UwSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(stop.orderLabel, style: context.text.labelLarge),
                Text(name.isEmpty ? 'Equipamento não informado' : name, style: context.text.titleMedium),
                if (equipment.model.isNotEmpty) Text('Modelo: ${equipment.model}', style: muted),
                if (equipment.serial.isNotEmpty) Text('Série: ${equipment.serial}', style: muted),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Ícone à esquerda e texto flexível, que quebra em quantas linhas precisar.
class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.icon, required this.label, required this.value, this.trailing});
  final IconData icon;
  final String label;
  final String value;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Icon(icon, color: context.uw.muted),
      const SizedBox(width: UwSpace.md),
      Expanded(
        child: MergeSemantics(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label, style: context.text.bodySmall?.copyWith(color: context.uw.muted)),
              Text(value.isEmpty ? 'Não informado' : value, style: context.text.bodyLarge?.copyWith(fontWeight: FontWeight.w600)),
            ],
          ),
        ),
      ),
      if (trailing != null) ...[const SizedBox(width: UwSpace.sm), trailing!],
    ],
  );
}

/// Campo do formulário: ícone e título (asterisco vermelho quando obrigatório) e o conteúdo
/// em toda a largura; o aviso só aparece quando falta algo.
class _Block extends StatelessWidget {
  const _Block({
    super.key,
    required this.icon,
    required this.label,
    required this.child,
    this.required = false,
    this.optional = false,
    this.error = '',
  });
  final IconData icon;
  final String label;
  final Widget child;
  final bool required;
  final bool optional;
  final String error;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Row(
        children: [
          Icon(icon, color: context.uw.muted),
          const SizedBox(width: UwSpace.md),
          Expanded(
            child: Text.rich(
              TextSpan(
                text: label,
                children: [
                  if (required) TextSpan(text: ' *', style: TextStyle(color: context.uw.danger)),
                  if (optional)
                    TextSpan(
                      text: ' (opcional)',
                      style: TextStyle(color: context.uw.muted, fontWeight: FontWeight.w400),
                    ),
                ],
              ),
              style: context.text.titleSmall,
              semanticsLabel: '$label${required ? ', obrigatório' : ''}${optional ? ', opcional' : ''}',
            ),
          ),
        ],
      ),
      const SizedBox(height: UwSpace.sm),
      child,
      if (error.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: UwSpace.xs),
          child: Semantics(liveRegion: true, child: Text(error, style: context.text.bodySmall?.copyWith(color: context.uw.danger))),
        ),
    ],
  );
}
