import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/shared/utils/json.dart';

class SupabasePushBackend implements PushBackend {
  SupabasePushBackend(this.db);
  final SupabaseClient db;

  Future<dynamic> _rpc(String name, [Json? params]) async =>
      await db.rpc(name, params: params).timeout(const Duration(seconds: 20));

  @override
  Future<void> register(String installationId, String token, String appVersion) async => _rpc('app_push_register_v1', {
    'p_installation': installationId,
    'p_token': token,
    'p_platform': 'android',
    'p_app_version': appVersion,
  });

  @override
  Future<void> unregister(String installationId) async => _rpc('app_push_unregister_v1', {'p_installation': installationId});

  @override
  Future<Map<String, bool>> preferences() async {
    final data = asJson(await _rpc('app_push_preferences_v1'));
    return {for (final key in pushCategories.keys) key: data[key] != false};
  }

  @override
  Future<void> setPreference(String category, bool enabled) async =>
      _rpc('app_push_set_preference_v1', {'p_category': category, 'p_enabled': enabled});
}
