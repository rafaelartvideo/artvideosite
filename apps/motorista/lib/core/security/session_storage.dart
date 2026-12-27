import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

/// A sessão do Supabase fica no armazenamento seguro do Android (Keystore), não em texto
/// aberto: o motorista continua conectado depois de fechar o aplicativo ou reiniciar o aparelho.
class SecureSessionStorage extends LocalStorage {
  const SecureSessionStorage();
  static const _key = 'union-motorista-session';
  static const _store = FlutterSecureStorage();

  @override
  Future<void> initialize() async {}

  @override
  Future<bool> hasAccessToken() async => (await _store.read(key: _key)) != null;

  @override
  Future<String?> accessToken() => _store.read(key: _key);

  @override
  Future<void> removePersistedSession() => _store.delete(key: _key);

  @override
  Future<void> persistSession(String persistSessionString) =>
      _store.write(key: _key, value: persistSessionString);
}
