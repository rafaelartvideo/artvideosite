import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/media/photo_capture.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/shared/widgets/uw_sheet.dart';

/// Botão "Câmera": pergunta entre foto e vídeo (quando há vídeo) e abre a câmera do Android.
Future<List<Attachment>> fromCamera(BuildContext context, MotoristaController c, {required bool videos}) async {
  c.mediaError = '';
  var video = false;
  if (videos) {
    final choice = await showUwChoice<bool>(
      context,
      title: 'Câmera',
      options: const [
        (value: false, icon: Icons.photo_camera_outlined, label: 'Tirar foto', hint: ''),
        (value: true, icon: Icons.videocam_outlined, label: 'Gravar vídeo', hint: 'Até $maxVideoSeconds segundos'),
      ],
    );
    if (choice == null) return const [];
    video = choice;
  }
  final path = video ? await c.captureVideo() : await c.capturePhoto();
  if (path == null) return const [];
  return [Attachment(path, duration: video ? await c.photos.videoDuration(path) : null)];
}

/// Botão "Anexar": galeria ou gerenciador de arquivos do Android.
Future<List<Attachment>> fromFiles(
  BuildContext context,
  MotoristaController c, {
  required bool videos,
  required int limit,
}) async {
  c.mediaError = '';
  final files = await showUwChoice<bool>(
    context,
    title: 'Anexar',
    options: [
      (value: false, icon: Icons.photo_library_outlined, label: 'Galeria', hint: videos ? 'Fotos e vídeos' : 'Fotos'),
      (value: true, icon: Icons.folder_outlined, label: 'Arquivos', hint: 'Gerenciador de arquivos'),
    ],
  );
  if (files == null) return const [];
  return c.pickAttachments(fromFiles: files, videos: videos, limit: limit);
}
