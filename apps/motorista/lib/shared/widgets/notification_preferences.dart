import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/core/push/push_controller.dart';
import 'package:motorista_union/shared/widgets/account_section.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

/// O que cada pessoa quer receber. Vale para a conta, em qualquer aparelho e módulo.
class NotificationPreferences extends StatefulWidget {
  const NotificationPreferences({super.key, required this.push});
  final PushController push;

  @override
  State<NotificationPreferences> createState() => _NotificationPreferencesState();
}

class _NotificationPreferencesState extends State<NotificationPreferences> {
  Map<String, bool>? _values;
  String _error = '';

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final values = await widget.push.backend.preferences();
      if (mounted) setState(() => (_values = values, _error = ''));
    } catch (e) {
      if (mounted) setState(() => _error = friendlyMessage(e));
    }
  }

  Future<void> _set(String category, bool enabled) async {
    final before = _values!;
    setState(() => _values = {...before, category: enabled});
    try {
      await widget.push.backend.setPreference(category, enabled);
    } catch (e) {
      if (!mounted) return;
      setState(() => _values = before);
      showMessage(context, friendlyMessage(e), tone: FeedbackTone.error);
    }
  }

  @override
  Widget build(BuildContext context) => SectionCard(
    title: 'Notificações',
    child: _values == null
        ? (_error.isEmpty
              ? const Center(child: SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2)))
              : TextButton(onPressed: _load, child: Text('$_error Tentar de novo')))
        : Column(
            children: [
              for (final category in pushCategories.entries)
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  title: Text(category.value),
                  value: _values![category.key] ?? true,
                  onChanged: (value) => unawaited(_set(category.key, value)),
                ),
            ],
          ),
  );
}
