import 'package:image_picker/image_picker.dart';

/// Captura de fotos pela câmera, compartilhada pelos módulos (evidências, etiquetas, anexos).
abstract class PhotoPort {
  /// Abre a câmera e devolve o caminho do arquivo capturado, ou `null` se o usuário cancelar.
  Future<String?> capture();
}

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
}
