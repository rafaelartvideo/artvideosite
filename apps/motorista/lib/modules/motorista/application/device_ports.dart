import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:geolocator/geolocator.dart';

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
