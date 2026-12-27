import 'package:flutter/foundation.dart';

/// Quem tem um aviso para mostrar ao usuário (erro, confirmação). A tela mostra uma única vez
/// e chama [clearMessage]. Notificações push entram aqui no futuro, sem mudar as telas.
abstract interface class MessageSource implements Listenable {
  String get message;
  void clearMessage();
}
