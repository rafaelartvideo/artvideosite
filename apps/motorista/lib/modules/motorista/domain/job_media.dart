import 'package:motorista_union/shared/utils/json.dart';

/// Grupo de fotos e vídeos de uma parada, na ordem em que aparecem.
enum MediaGroup {
  equipment('equipment', 'Equipamento e sintoma'),
  label('label', 'Etiqueta'),
  pickup('pickup_evidence', 'Coleta'),
  receipt('receipt', 'Recebimento na assistência'),
  delivery('delivery_evidence', 'Entrega'),
  returned('return_evidence', 'Devolução'),
  payment('payment_proof', 'Comprovante de pagamento');

  const MediaGroup(this.code, this.title);
  final String code;
  final String title;
}

/// Arquivo de uma parada. O conteúdo só é baixado quando aparece na tela.
class JobMedia {
  const JobMedia({required this.group, required this.bucket, required this.path, this.mimeType = '', this.rotation = 0});

  /// `null` para um grupo que esta versão não conhece ou registro incompleto.
  static JobMedia? fromJson(Json json) {
    final group = MediaGroup.values.where((g) => g.code == json['kind']).firstOrNull;
    final bucket = str(json['bucket']);
    final path = str(json['path']);
    if (group == null || bucket.isEmpty || path.isEmpty) return null;
    final rotation = json['rotation'];
    return JobMedia(
      group: group,
      bucket: bucket,
      path: path,
      mimeType: str(json['mime_type']),
      rotation: rotation is num ? rotation.toInt() : 0,
    );
  }

  final MediaGroup group;
  final String bucket;
  final String path;
  final String mimeType;

  /// Graus definidos no CRM (0, 90, 180 ou 270).
  final int rotation;

  String get key => '$bucket/$path';

  bool get isVideo =>
      mimeType.startsWith('video/') || const ['.mp4', '.mov', '.webm'].any(path.toLowerCase().endsWith);
}
