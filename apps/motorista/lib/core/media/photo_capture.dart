import 'dart:io';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:image_picker_android/image_picker_android.dart';
import 'package:image_picker_platform_interface/image_picker_platform_interface.dart';
import 'package:video_player/video_player.dart';

/// Captura e escolha de fotos e vídeos, compartilhada pelos módulos (evidências, comprovantes,
/// etiquetas, anexos). Usa a câmera, o seletor de mídia e o seletor de arquivos do próprio
/// Android: nenhuma permissão de armazenamento é pedida.
abstract class PhotoPort {
  /// Abre a câmera e devolve o caminho do arquivo capturado, ou `null` se o usuário cancelar.
  Future<String?> capture();

  /// Abre a câmera em modo vídeo (no máximo [maxVideoSeconds] s) e devolve o caminho do arquivo.
  Future<String?> captureVideo();

  /// Arquivos já existentes, escolhidos na galeria.
  Future<List<String>> pickFromGallery({required bool videos});

  /// Arquivos já existentes, escolhidos no gerenciador de arquivos.
  Future<List<String>> pickFromFiles({required bool videos});

  /// Duração do vídeo; `null` quando não é possível ler.
  Future<Duration?> videoDuration(String path);
}

/// Duração máxima do vídeo de evidência.
const maxVideoSeconds = 30;

/// Arquivo escolhido pelo usuário, já conferido (formato, tamanho e duração).
class Attachment {
  const Attachment(this.path, {this.duration});
  final String path;

  /// Só em vídeos.
  final Duration? duration;

  bool get isVideo => const {'mp4', 'mov', 'webm'}.contains(path.substring(path.lastIndexOf('.') + 1).toLowerCase());
}

class CameraPhotos implements PhotoPort {
  CameraPhotos() {
    final platform = ImagePickerPlatform.instance;
    // Seletor de fotos do Android também nas versões anteriores ao Android 16.
    if (platform is ImagePickerAndroid) platform.useAndroidPhotoPicker = true;
  }

  final ImagePicker _picker = ImagePicker();

  @override
  Future<String?> capture() async {
    final file = await _picker.pickImage(
      source: ImageSource.camera,
      maxWidth: 1800,
      maxHeight: 1800,
      imageQuality: 82,
    );
    return file?.path;
  }

  @override
  Future<String?> captureVideo() async {
    final file = await _picker.pickVideo(
      source: ImageSource.camera,
      maxDuration: const Duration(seconds: maxVideoSeconds),
    );
    return file?.path;
  }

  @override
  Future<List<String>> pickFromGallery({required bool videos}) async {
    // As fotos saem redimensionadas como as da câmera; vídeos não são alterados.
    final files = videos
        ? await _picker.pickMultipleMedia(maxWidth: 1800, maxHeight: 1800, imageQuality: 82)
        : await _picker.pickMultiImage(maxWidth: 1800, maxHeight: 1800, imageQuality: 82);
    return [for (final file in files) file.path];
  }

  @override
  Future<List<String>> pickFromFiles({required bool videos}) async {
    final files = await openFiles(
      acceptedTypeGroups: [
        XTypeGroup(
          label: videos ? 'Fotos e vídeos' : 'Fotos',
          mimeTypes: [
            'image/jpeg',
            'image/png',
            'image/webp',
            if (videos) ...['video/mp4', 'video/quicktime', 'video/webm'],
          ],
        ),
      ],
    );
    return [for (final file in files) file.path];
  }

  @override
  Future<Duration?> videoDuration(String path) async {
    final player = VideoPlayerController.file(File(path));
    try {
      await player.initialize().timeout(const Duration(seconds: 10));
      return player.value.duration;
    } catch (_) {
      return null;
    } finally {
      await player.dispose();
    }
  }
}


// Prepare before persisting the outbox, so retries always use the same bytes
// and extension. Native temporary files are only deleted by their owner.
Future<String?> optimizeVideoForUpload(String path) async {
  if (!Platform.isAndroid) return null;
  try {
    return await const MethodChannel('unionworld/video_optimizer')
        .invokeMethod<String>('compress', {'path': path});
  } catch (_) {
    return null;
  }
}
