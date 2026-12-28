import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/journey_finance.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/modules/motorista/presentation/attachment_actions.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/formatters/money_input.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/shared/widgets/action_button.dart';
import 'package:motorista_union/shared/widgets/attachment_field.dart';
import 'package:motorista_union/shared/widgets/media_viewer.dart';
import 'package:motorista_union/shared/widgets/uw_components.dart';
import 'package:motorista_union/shared/widgets/uw_fields.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

Future<void> showExpenses(BuildContext context, MotoristaController controller, Journey journey) =>
    showUwSheet<void>(context, builder: (_) => ExpensesSheet(controller: controller, journey: journey));

IconData _categoryIcon(String category) => switch (category) {
  'fuel' => Icons.local_gas_station_outlined,
  'toll' => Icons.toll_outlined,
  'parking' => Icons.local_parking_rounded,
  'maintenance' => Icons.build_outlined,
  _ => Icons.receipt_outlined,
};

/// Total, registro e histórico das despesas da jornada. O motorista não edita nem cancela:
/// as regras financeiras só permitem registrar.
class ExpensesSheet extends StatefulWidget {
  const ExpensesSheet({super.key, required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  State<ExpensesSheet> createState() => _ExpensesSheetState();
}

class _ExpensesSheetState extends State<ExpensesSheet> {
  String _category = 'fuel';
  final _amount = TextEditingController();
  final _description = TextEditingController();
  final _liters = TextEditingController();
  final List<Attachment> _receipt = [];
  List<Json> _saved = [];
  bool _loading = true;
  bool _picking = false;
  int _waiting = 0;
  String _error = '';

  MotoristaController get _c => widget.controller;

  List<PendingOp> get _pending =>
      _c.engine.pending.where((o) => o.kind == OpKind.expense && o.shiftId == widget.journey.id).toList();

  @override
  void initState() {
    super.initState();
    _waiting = _pending.length;
    _c.engine.addListener(_onQueue);
    _load();
  }

  @override
  void dispose() {
    _c.engine.removeListener(_onQueue);
    _c.discardTemporaryPhotos([for (final a in _receipt) a.path]);
    _amount.dispose();
    _description.dispose();
    _liters.dispose();
    super.dispose();
  }

  /// Uma despesa saiu da fila: a lista do servidor mudou.
  void _onQueue() {
    final now = _pending.length;
    final sent = now < _waiting;
    _waiting = now;
    if (sent) _load();
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    try {
      final data = await _c.backend.expenses(_c.org, widget.journey.id);
      if (mounted) setState(() => _saved = data);
    } catch (_) {
      // Sem internet: aparecem só as que estão na fila.
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _attach(Future<List<Attachment>> Function() pick) async {
    setState(() => _picking = true);
    final picked = await pick();
    await _c.discardTemporaryPhotos([for (final a in picked.skip(1 - _receipt.length)) a.path]);
    if (!mounted) return;
    setState(() {
      _picking = false;
      _error = _c.mediaError;
      _receipt.addAll(picked.take(1 - _receipt.length));
    });
  }

  String get _text => _description.text.trim().isEmpty ? expenseCategories[_category]! : _description.text.trim();

  bool _alreadyThere(double amount) => [for (final o in _pending) asJson(o.payload), ..._saved].any(
    (e) => str(e['category']) == _category && toDouble(e['amount']) == amount && str(e['description']) == _text,
  );

  Future<bool> _confirmRepeated(double amount) async =>
      await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Despesa repetida?'),
          content: Text('Já existe uma despesa igual de ${formatMoney(amount)} nesta jornada. Registrar mesmo assim?'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
            TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Registrar')),
          ],
        ),
      ) ??
      false;

  Future<void> _add() async {
    final amount = parseBrl(_amount.text);
    if (amount == null || amount <= 0) return setState(() => _error = 'Informe um valor válido.');
    final liters = _category == 'fuel' ? parseDecimal(_liters.text) : null;
    if (_category == 'fuel' && (liters == null || liters <= 0)) {
      return setState(() => _error = 'Informe os litros abastecidos.');
    }
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _error = '');
    if (_alreadyThere(amount) && !await _confirmRepeated(amount)) return;
    if (!mounted) return;
    final error = await _c.addExpense(
      category: _category,
      amount: amount,
      description: _text,
      liters: liters,
      receipt: _receipt.isEmpty ? null : _receipt.first.path,
    );
    if (!mounted) return;
    if (error != null) return setState(() => _error = error);
    setState(() {
      _amount.clear();
      _description.clear();
      _liters.clear();
      _receipt.clear();
    });
    showFeedback(messenger, _c.online ? 'Despesa registrada.' : 'Despesa guardada. Será enviada ao reconectar.',
        _c.online ? FeedbackTone.success : FeedbackTone.warning);
    await _load();
  }

  Widget _amountAndLiters() {
    final value = UwTextField(
      label: 'Valor',
      controller: _amount,
      prefixText: 'R\$ ',
      hint: '0,00',
      keyboardType: TextInputType.number,
      inputFormatters: const [BrlInputFormatter()],
    );
    if (_category != 'fuel') return value;
    final liters = UwTextField(
      label: 'Litros',
      controller: _liters,
      hint: '0,0',
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
    );
    return LayoutBuilder(
      builder: (context, box) => box.maxWidth < 300 || MediaQuery.textScalerOf(context).scale(1) > 1.3
          ? Column(children: [value, const SizedBox(height: UwSpace.md), liters])
          : Row(
              children: [
                Expanded(child: value),
                const SizedBox(width: UwSpace.md),
                Expanded(child: liters),
              ],
            ),
    );
  }

  Widget _tile(Json expense, {required bool pending, String? localReceipt}) {
    final path = str(expense['receipt_path']);
    final viewer = localReceipt != null
        ? MediaItem.image(FileImage(File(localReceipt)), title: 'Comprovante')
        : path.isEmpty
        ? null
        : MediaItem.remoteImage(title: 'Comprovante', url: () => _c.backend.signedReceiptUrl(path));
    final when = parseDate(expense['created_at']);
    final category = str(expense['category']);
    final liters = toDouble(expense['liters']);
    final description = str(expense['description']);
    return Padding(
      padding: const EdgeInsets.only(bottom: UwSpace.sm),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(UwSpace.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              UwValueRow(expenseCategories[category] ?? 'Despesa', formatMoney(expense['amount']), icon: _categoryIcon(category)),
              Text(
                [
                  if (description.isNotEmpty) description,
                  if (when != null) formatDateTime(when),
                  if (liters != null) '${liters.toStringAsFixed(1).replaceAll('.', ',')} L',
                ].join(' · '),
                style: context.text.bodySmall?.copyWith(color: context.uw.muted),
              ),
              const SizedBox(height: UwSpace.sm),
              Row(
                children: [
                  Flexible(child: SyncChip(pending: pending)),
                  const Spacer(),
                  if (viewer != null)
                    IconButton(
                      tooltip: 'Ver comprovante',
                      icon: const Icon(Icons.receipt_long_outlined),
                      onPressed: () => openMediaViewer(context, [viewer]),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final pending = _pending;
    final totals = ExpenseTotals.of([for (final o in pending) asJson(o.payload), ..._saved]);
    final muted = context.text.bodySmall?.copyWith(color: context.uw.muted);
    return UwSheetBody(
      title: 'Despesas da jornada',
      footer: ListenableBuilder(
        listenable: _c,
        builder: (_, _) => Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_error.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: UwSpace.sm),
                child: InfoBanner(icon: Icons.error_outline_rounded, color: context.uw.danger, text: _error),
              ),
            ActionButton(
              tone: context.uw.delivery,
              label: 'Registrar despesa',
              icon: Icons.add_rounded,
              loading: _c.busy,
              loadingLabel: 'Registrando...',
              onPressed: _picking ? null : _add,
            ),
          ],
        ),
      ),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(UwSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Total registrado', style: muted),
                Text(formatMoney(totals.total), style: context.text.headlineSmall),
                const SizedBox(height: UwSpace.xs),
                UwValueRow('Combustível', formatMoney(totals.fuel), icon: Icons.local_gas_station_outlined),
                UwValueRow('Outras despesas', formatMoney(totals.other), icon: Icons.receipt_outlined),
              ],
            ),
          ),
        ),
        const SizedBox(height: UwSpace.lg),
        UwDropdown<String>(
          label: 'Categoria',
          value: _category,
          options: expenseCategories,
          onChanged: (v) => setState(() => _category = v),
        ),
        const SizedBox(height: UwSpace.md),
        _amountAndLiters(),
        const SizedBox(height: UwSpace.md),
        UwTextField(
          label: 'Descrição',
          controller: _description,
          maxLength: 500,
          textCapitalization: TextCapitalization.sentences,
        ),
        if (_c.backend.receiptsSupported) ...[
          const SizedBox(height: UwSpace.md),
          AttachmentField(
            label: 'Comprovante',
            items: _receipt,
            max: 1,
            busy: _picking,
            onCamera: () => _attach(() => fromCamera(context, _c, videos: false)),
            onAttach: () => _attach(() => fromFiles(context, _c, videos: false, limit: 1)),
            onRemove: (a) {
              _c.discardTemporaryPhotos([a.path]);
              setState(() => _receipt.remove(a));
            },
          ),
        ],
        const SizedBox(height: UwSpace.lg),
        Text('Histórico', style: context.text.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
        const SizedBox(height: UwSpace.sm),
        if (_loading) const UwSkeleton(count: 2),
        if (!_loading && pending.isEmpty && _saved.isEmpty) Text('Nenhuma despesa nesta jornada.', style: muted),
        for (final op in pending) _tile(asJson(op.payload), pending: true, localReceipt: op.receiptPath),
        for (final e in _saved) _tile(e, pending: false),
      ],
    );
  }
}
