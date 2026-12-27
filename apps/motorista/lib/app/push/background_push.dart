import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/widgets.dart';

import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/modules/motorista/application/background_push.dart';

/// Ponto de entrada das notificações com o aplicativo em segundo plano ou encerrado. Roda em
/// outro isolate: cada módulo faz só o que precisa, rápido, sem interface e sem rede.
@pragma('vm:entry-point')
Future<void> unionBackgroundPush(RemoteMessage message) async {
  WidgetsFlutterBinding.ensureInitialized();
  final push = PushMessage.from(message.data);
  if (push.module == 'motorista') await motoristaBackgroundPush(push);
}
