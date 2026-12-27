import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/shared/utils/json.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/outbox.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

const _categories = {
  'fuel': 'Combustível',
  'toll': 'Pedágio',
  'parking': 'Estacionamento',
  'maintenance': 'Manutenção',
  'other': 'Outras',
};

Future<void> showExpenses(BuildContext context, MotoristaController controller, Journey journey) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => _ExpensesSheet(controller: controller, journey: journey),
  );
}

class _ExpensesSheet extends StatefulWidget {
  const _ExpensesSheet({required this.controller, required this.journey});
  final MotoristaController controller;
  final Journey journey;

  @override
  State<_ExpensesSheet> createState() => _ExpensesSheetState();
}

class _ExpensesSheetState extends State<_ExpensesSheet> {
  String _category = 'fuel';
  final _amount = TextEditingController();
  final _description = TextEditingController();
  final _liters = TextEditingController();
  List<Json> _saved = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _amount.dispose();
    _description.dispose();
    _liters.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await widget.controller.backend.expenses(widget.controller.org, widget.journey.id);
      if (mounted) setState(() => _saved = data);
    } catch (_) {
      // sem internet: mostra apenas as pendentes
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  double? _number(String text) => double.tryParse(text.trim().replaceAll('.', '').replaceAll(',', '.'));

  Future<void> _add() async {
    final c = widget.controller;
    final amount = _number(_amount.text);
    if (amount == null) return showMessage(context, 'Informe um valor válido.');
    await c.addExpense(
      category: _category,
      amount: amount,
      description: _description.text.trim().isEmpty ? _categories[_category]! : _description.text,
      liters: _category == 'fuel' ? _number(_liters.text) : null,
    );
    if (!mounted) return;
    if (c.message.isEmpty) {
      _amount.clear();
      _description.clear();
      _liters.clear();
      showMessage(context, c.online ? 'Despesa registrada.' : 'Despesa guardada. Será enviada ao reconectar.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.of(context).viewInsets.bottom;
    final waiting = widget.controller.engine.pending.where((o) => o.kind == OpKind.expense).toList();
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + bottom),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Despesas da jornada', style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _category,
                decoration: const InputDecoration(labelText: 'Categoria'),
                items: [for (final e in _categories.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: (v) => setState(() => _category = v ?? 'fuel'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: 'Valor (R\$)'),
              ),
              if (_category == 'fuel') ...[
                const SizedBox(height: 10),
                TextField(
                  controller: _liters,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'Litros abastecidos'),
                ),
              ],
              const SizedBox(height: 10),
              TextField(controller: _description, decoration: const InputDecoration(labelText: 'Descrição')),
              const SizedBox(height: 12),
              ListenableBuilder(
                listenable: widget.controller,
                builder: (_, _) => FilledButton(
                  onPressed: widget.controller.busy ? null : _add,
                  child: const Text('Registrar despesa'),
                ),
              ),
              const SizedBox(height: 16),
              if (_loading) const Center(child: CircularProgressIndicator(strokeWidth: 2)),
              for (final op in waiting)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  title: Text('${_categories[str(asJson(op.payload)['category'])] ?? 'Despesa'} · ${formatMoney(asJson(op.payload)['amount'])}'),
                  subtitle: Text(str(asJson(op.payload)['description'])),
                  trailing: const SyncChip(pending: true),
                ),
              for (final e in _saved)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  title: Text('${_categories[str(e['category'])] ?? 'Despesa'} · ${formatMoney(e['amount'])}'),
                  subtitle: Text('${str(e['description'])} · ${formatHour(e['created_at'])}'),
                  trailing: const SyncChip(pending: false),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
