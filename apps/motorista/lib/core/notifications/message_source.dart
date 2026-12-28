import 'package:flutter/foundation.dart';

enum FeedbackTone { info, success, warning, error }

/// Quem tem um aviso para mostrar ao usuário (erro, confirmação). A tela mostra uma única vez
/// e chama [clearMessage]. Notificações push entram aqui no futuro, sem mudar as telas.
abstract interface class MessageSource implements Listenable {
  String get message;
  FeedbackTone get messageTone;
  void clearMessage();
}
