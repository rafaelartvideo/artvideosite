import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';

import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';

import 'package:motorista_union/modules/motorista/domain/tracking_settings.dart';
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

  /// Última posição que o aparelho já tem, sem ligar o GPS nem pedir permissão.
  Future<LocationFix?> lastKnown();

  /// Uma leitura nova para conferir o sinal. Não pede permissão e não abre outro rastreador.
  Future<LocationFix?> probe();

  /// Posição atual para iniciar a jornada: só uma leitura nova e precisa serve (nunca a última
  /// conhecida). Falha com [StateError] que diz o motivo real.
  Future<LocationFix> fresh({required int maxAccuracyMeters});
}

/// Avisos locais enquanto o aplicativo está em execução. Não é push: com o processo encerrado
/// nada chega.
abstract class NotifierPort {
  Future<void> show(String title, String body);
}

class SilentNotifier implements NotifierPort {
  const SilentNotifier();
  @override
  Future<void> show(String title, String body) async {}
}

class NativeNotifier implements NotifierPort {
  static const _channel = MethodChannel('br.com.unionworld/notify');

  @override
  Future<void> show(String title, String body) async {
    try {
      await _channel.invokeMethod<void>('show', {'title': title, 'body': body});
    } on PlatformException {
      // Sem permissão de notificação: a tela mostra a mudança ao ser aberta.
    } on MissingPluginException {
      // Plataforma sem o canal nativo.
    }
  }
}

class DeviceLocation implements LocationPort {
  static LocationFix _toFix(Position p) =>
      LocationFix(latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, at: p.timestamp);

  @override
  Future<LocationFix?> lastKnown() async {
    try {
      final position = await Geolocator.getLastKnownPosition();
      return position == null ? null : _toFix(position);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<LocationFix?> probe() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) return null;
      final permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) return null;
      return _toFix(
        await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)),
        ),
      );
    } catch (_) {
      return null;
    }
  }

  @override
  Future<LocationFix> fresh({required int maxAccuracyMeters}) async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw StateError('O GPS está desligado. Ative a localização do aparelho e tente novamente.');
    }
    final permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) {
      throw StateError('Permissão de localização não concedida.');
    }
    var reason = 'Não foi possível obter a localização. Vá para um local aberto e tente novamente.';
    try {
      final positions = Geolocator.getPositionStream(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.best),
      ).timeout(const Duration(seconds: 30));
      final deadline = DateTime.now().add(const Duration(seconds: 30));
      await for (final p in positions) {
        final rejected = rejectFix(
          accuracy: p.accuracy,
          timestamp: p.timestamp,
          now: DateTime.now(),
          maxAccuracyMeters: maxAccuracyMeters,
        );
        if (rejected == null) {
          return LocationFix(latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, at: p.timestamp);
        }
        reason = rejected;
        if (DateTime.now().isAfter(deadline)) break;
      }
    } on TimeoutException {
      // fica o motivo da última leitura recusada
    } catch (_) {
      throw StateError('Localização indisponível neste aparelho. Verifique o GPS e tente novamente.');
    }
    throw StateError(reason);
  }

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

/// Fotos das paradas (etiqueta) em cache: continuam disponíveis sem internet.
class LabelCache {
  LabelCache(this.directory) {
    directory.createSync(recursive: true);
  }
  final Directory directory;

  /// Nome derivado do caminho (estável entre execuções, seguro para o sistema de arquivos).
  File fileFor(String storagePath) {
    var name = base64Url.encode(utf8.encode(storagePath)).replaceAll('=', '');
    // O Android limita o nome do arquivo a 255 bytes; caminhos longos viram um resumo estável.
    if (name.length > 200) name = sha1.convert(utf8.encode(storagePath)).toString();
    return File('${directory.path}${Platform.pathSeparator}$name.jpg');
  }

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
