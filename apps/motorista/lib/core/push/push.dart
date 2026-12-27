/// Notificações push do Union World: contrato do núcleo, igual para todos os módulos.
///
/// O Firebase só transporta. Quem recebe o quê é decidido no servidor; o aplicativo registra o
/// aparelho, mostra e abre a tela do módulo indicado.
library;

/// Conteúdo de uma notificação (os `data` enviados pelo servidor, sempre texto).
class PushMessage {
  const PushMessage(this.data);
  final Map<String, String> data;

  factory PushMessage.from(Map<dynamic, dynamic> raw) =>
      PushMessage({for (final e in raw.entries) '${e.key}': '${e.value}'});

  String get module => data['module'] ?? '';
  String get organizationId => data['org'] ?? '';
  String get event => data['event'] ?? '';
  String get category => data['category'] ?? '';
  String get title => data['title'] ?? '';
  String get body => data['body'] ?? '';
}

/// Categorias que o usuário pode ligar ou desligar (as mesmas do banco e dos canais Android).
const pushCategories = <String, String>{
  'assignments': 'Novas atribuições',
  'changes': 'Alterações e reagendamentos',
  'cancellations': 'Cancelamentos',
  'notices': 'Avisos da operação',
};

/// Transporte (Firebase). Falso nos testes.
abstract class PushTransport {
  /// `false` quando o aplicativo foi gerado sem a configuração do Firebase.
  Future<bool> initialize();
  Future<String?> token();
  Stream<String> get tokenRefresh;

  /// Chegou com o aplicativo aberto.
  Stream<PushMessage> get received;

  /// Toque na notificação com o aplicativo em segundo plano.
  Stream<PushMessage> get opened;

  /// Toque na notificação que abriu o aplicativo.
  Future<PushMessage?> launched();
  Future<void> requestPermission();

  /// Invalida o token deste aparelho.
  Future<void> forget();
}

/// Registro do aparelho e preferências no Supabase. Falso nos testes.
abstract class PushBackend {
  Future<void> register(String installationId, String token, String appVersion);
  Future<void> unregister(String installationId);
  Future<Map<String, bool>> preferences();
  Future<void> setPreference(String category, bool enabled);
}
