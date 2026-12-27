import 'dart:io';

import 'package:path_provider/path_provider.dart';

import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/modules/motorista/application/tracking.dart';

/// Jornada encerrada ou cancelada pela gestão com o aplicativo fora da tela: desliga o GPS sem
/// esperar o motorista abrir o app. A notificação não é o rastreamento; é só o aviso de parar.
Future<void> motoristaBackgroundPush(PushMessage push, {LocalStore? store, TrackerPort? tracker}) async {
  if (push.event != 'journey_closed') return;
  try {
    final local = store ?? FileLocalStore(Directory('${(await getApplicationSupportDirectory()).path}/store'));
    final intent = await local.read(trackingIntentFile);
    if (intent == null || intent['active'] != true || intent['shift_id'] != push.data['shift_id']) return;
    await (tracker ?? TraccarTrackerPort()).stop();
    await local.write(trackingIntentFile, {'active': false});
  } catch (_) {
    // Ao ser aberto, o aplicativo concilia com o servidor e desliga.
  }
}
