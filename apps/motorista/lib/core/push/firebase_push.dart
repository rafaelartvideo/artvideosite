import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import 'package:motorista_union/core/push/push.dart';

/// Usa o token FCM (padrão do Android), alvo do envio HTTP v1. A biblioteca o marca como obsoleto
/// em favor do registro por FID, desligado por padrão; migrar exige mudar também o servidor.
///
/// Firebase Cloud Messaging. A configuração vem de `android/app/google-services.json`, gerado só
/// na compilação; sem ele, [initialize] devolve `false` e o aplicativo funciona sem push.
class FirebasePushTransport implements PushTransport {
  FirebasePushTransport(this.background);

  /// Tratador de segundo plano (função de topo), definido por quem monta o aplicativo.
  final Future<void> Function(RemoteMessage message) background;

  @override
  Future<bool> initialize() async {
    try {
      await Firebase.initializeApp();
    } catch (_) {
      return false;
    }
    FirebaseMessaging.onBackgroundMessage(background);
    return true;
  }

  @override
  // ignore: deprecated_member_use
  Future<String?> token() => FirebaseMessaging.instance.getToken();
  @override
  // ignore: deprecated_member_use
  Stream<String> get tokenRefresh => FirebaseMessaging.instance.onTokenRefresh;
  @override
  Stream<PushMessage> get received => FirebaseMessaging.onMessage.map((m) => PushMessage.from(m.data));
  @override
  Stream<PushMessage> get opened => FirebaseMessaging.onMessageOpenedApp.map((m) => PushMessage.from(m.data));

  @override
  Future<PushMessage?> launched() async {
    final message = await FirebaseMessaging.instance.getInitialMessage();
    return message == null ? null : PushMessage.from(message.data);
  }

  @override
  Future<void> requestPermission() async => await FirebaseMessaging.instance.requestPermission();

  @override
  // ignore: deprecated_member_use
  Future<void> forget() => FirebaseMessaging.instance.deleteToken();
}
