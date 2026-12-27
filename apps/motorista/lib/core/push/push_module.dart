/// O que um módulo implementa para participar das notificações. Opcional: módulo sem isto só
/// tem a tela inicial aberta quando a notificação dele é tocada.
abstract interface class PushAwareRuntime {
  /// `true` quando o módulo já pede a permissão de notificação na própria tela.
  bool get asksNotificationPermission;

  /// Toque numa notificação do módulo (deep link).
  void openLink(Map<String, String> data);

  /// Chegou uma notificação do módulo com o aplicativo aberto.
  void onPush(Map<String, String> data);
}
