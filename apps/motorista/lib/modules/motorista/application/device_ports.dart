import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Posição obtida no aparelho no momento da confirmação.
class LocationFix {
  const LocationFix({required this.latitude, required this.longitude, required this.accuracy, required this.at});
  final double latitude;
  final double longitude;
  final double accuracy;
  final DateTime at;

  Json toPayload() => {
    'lat': latitude,
    'lon': longitude,
    'accuracy': accuracy,
    'at': at.toUtc().toIso8601String(),
  };
}

abstract class LocationPort {
  /// `null` quando não há posição confiável (GPS desligado, sem permissão ou sem sinal).
  Future<LocationFix?> current();
}

class DeviceLocation implements LocationPort {
  @override
  Future<LocationFix?> current() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) return null;
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) return null;
      Position? position;
      try {
        position = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)),
        );
      } on TimeoutException {
        position = await Geolocator.getLastKnownPosition();
        if (position != null && DateTime.now().difference(position.timestamp) > const Duration(minutes: 2)) {
          position = null;
        }
      }
      if (position == null) return null;
      return LocationFix(
        latitude: position.latitude,
        longitude: position.longitude,
        accuracy: position.accuracy,
        at: position.timestamp,
      );
    } catch (_) {
      return null;
    }
  }
}

abstract class PhotoPort {
  /// Abre a câmera e devolve o caminho do arquivo capturado, ou `null` se o motorista cancelar.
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

/// Nova versão publicada pelo Union World (arquivo latest.json da release do aplicativo).
class UpdateInfo {
  const UpdateInfo({required this.version, required this.build, required this.url, this.notes = '', this.sha256 = ''});
  final String version;
  final int build;
  final String url;
  final String notes;
  final String sha256;

  static UpdateInfo? parse(Object? body) {
    final data = asJson(body);
    final build = (data['build'] as num?)?.toInt();
    if (build == null) return null;
    final url = str(data['url'], apkDownloadUrl);
    final uri = Uri.tryParse(url);
    // Só aceita link HTTPS do próprio repositório de releases.
    if (uri == null || uri.scheme != 'https' || uri.host != 'github.com' || !uri.path.startsWith('/$releaseRepository/')) {
      return null;
    }
    return UpdateInfo(
      version: str(data['version']),
      build: build,
      url: url,
      notes: str(data['notes']),
      sha256: str(data['sha256']),
    );
  }
}

abstract class UpdatePort {
  Future<UpdateInfo?> latest();
}

class GithubUpdates implements UpdatePort {
  @override
  Future<UpdateInfo?> latest() async {
    try {
      final response = await http.get(Uri.parse(updateManifestUrl)).timeout(const Duration(seconds: 10));
      if (response.statusCode != 200) return null;
      return UpdateInfo.parse(jsonDecode(utf8.decode(response.bodyBytes)));
    } on Exception {
      return null;
    }
  }
}

/// Etiquetas em cache: a foto da etiqueta continua disponível sem internet.
class LabelCache {
  LabelCache(this.directory) {
    directory.createSync(recursive: true);
  }
  final Directory directory;

  /// Nome derivado do caminho (estável entre execuções, seguro para o sistema de arquivos).
  File fileFor(String storagePath) => File(
    '${directory.path}${Platform.pathSeparator}${base64Url.encode(utf8.encode(storagePath)).replaceAll('=', '')}.jpg',
  );

  File? cached(String storagePath) {
    final file = fileFor(storagePath);
    return file.existsSync() ? file : null;
  }

  Future<void> save(String storagePath, List<int> bytes) async {
    final file = fileFor(storagePath);
    final temp = File('${file.path}.tmp');
    await temp.writeAsBytes(bytes, flush: true);
    await temp.rename(file.path);
  }

  /// Remove etiquetas que não pertencem mais à jornada atual.
  Future<void> prune(Set<String> keep) async {
    final keepNames = keep.map((p) => fileFor(p).path).toSet();
    if (!await directory.exists()) return;
    await for (final entity in directory.list()) {
      if (entity is File && entity.path.endsWith('.jpg') && !keepNames.contains(entity.path)) {
        await entity.delete();
      }
    }
  }
}
