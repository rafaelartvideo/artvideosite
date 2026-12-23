import 'package:image_picker/image_picker.dart';

/// Captura de fotos pela câmera, compartilhada pelos módulos (evidências, etiquetas, anexos).
abstract class PhotoPort {
  /// Abre a câmera e devolve o caminho do arquivo capturado, ou `null` se o usuário cancelar.
  Future<String?> capture();

  /// Abre a câmera em modo vídeo (no máximo [maxVideoSeconds] s) e devolve o caminho do arquivo.
  Future<String?> captureVideo();
}

/// Duração máxima do vídeo de evidência gravado pelo motorista.
const maxVideoSeconds = 30;

class CameraPhotos implements PhotoPort {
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
}
