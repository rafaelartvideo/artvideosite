import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart' show ThemeMode;

import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Preferências do aparelho: tema e a última empresa escolhida por cada usuário.
class AppPreferences extends ChangeNotifier {
  AppPreferences(this._local);
  final LocalStore _local;

  ThemeMode themeMode = ThemeMode.system;
  final Map<String, String> _organizations = {};

  Future<void> load() async {
    final data = await _local.read('prefs');
    themeMode = switch (data?['theme']) {
      'light' => ThemeMode.light,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.system,
    };
    final saved = data?['organizations'];
    _organizations.clear();
    if (saved is Map) {
      for (final e in saved.entries) {
        if (e.key is String && e.value is String && (e.value as String).isNotEmpty) _organizations[e.key as String] = e.value as String;
      }
    }
    notifyListeners();
  }

  String? organizationFor(String userId) => _organizations[userId];

  Future<void> setThemeMode(ThemeMode mode) async {
    themeMode = mode;
    notifyListeners();
    await _save();
  }

  Future<void> setOrganization(String userId, String organizationId) async {
    _organizations[userId] = organizationId;
    await _save();
  }

  /// Ao sair, a escolha de empresa daquele usuário é esquecida (o tema continua).
  Future<void> forgetUser(String userId) async {
    if (_organizations.remove(userId) != null) await _save();
  }

  Future<void> _save() => _local.write('prefs', {
    'theme': themeMode.name,
    'organizations': asJson(_organizations),
  });
}
