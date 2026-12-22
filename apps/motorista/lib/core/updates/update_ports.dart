import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/updates/update_manifest.dart';

// ── Consulta de versões ─────────────────────────────────────────────────────────────────
abstract class ManifestSource {
  /// `null` quando não foi possível consultar (sem rede ou arquivo inválido).
  Future<UpdateManifest?> fetch();
}

class GithubManifestSource implements ManifestSource {
  @override
  Future<UpdateManifest?> fetch() async {
    try {
      final response = await http.get(Uri.parse(updateManifestUrl)).timeout(const Duration(seconds: 12));
      if (response.statusCode != 200) return null;
      return UpdateManifest.parse(jsonDecode(utf8.decode(response.bodyBytes)));
    } on Exception {
      return null;
    }
  }
}

// ── Download ────────────────────────────────────────────────────────────────────────────
class CancelToken {
  bool _cancelled = false;
  final List<void Function()> _listeners = [];
  bool get cancelled => _cancelled;

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    for (final l in _listeners) {
      l();
    }
  }

  void onCancel(void Function() listener) => _listeners.add(listener);
}

class DownloadCancelled implements Exception {
  const DownloadCancelled();
}

class DownloadFailure implements Exception {
  const DownloadFailure(this.message, {this.storage = false});
  final String message;

  /// Falta de espaço no aparelho.
  final bool storage;
  @override
  String toString() => message;
}

abstract class ApkDownloader {
  /// Baixa [url] para [target]. Em qualquer falha ou cancelamento o arquivo parcial é removido.
  Future<void> download({
    required Uri url,
    required File target,
    required void Function(int received, int total) onProgress,
    required CancelToken cancel,
    int? expectedSize,
  });
}

class HttpApkDownloader implements ApkDownloader {
  @override
  Future<void> download({
    required Uri url,
    required File target,
    required void Function(int received, int total) onProgress,
    required CancelToken cancel,
    int? expectedSize,
  }) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 20);
    cancel.onCancel(() => client.close(force: true));
    IOSink? sink;
    try {
      await target.parent.create(recursive: true);
      if (target.existsSync()) await target.delete();
      final request = await client.getUrl(url);
      final response = await request.close().timeout(const Duration(seconds: 30));
      if (response.statusCode != 200) {
        throw DownloadFailure('O servidor respondeu ${response.statusCode}. Tente novamente em instantes.');
      }
      final total = response.contentLength > 0 ? response.contentLength : (expectedSize ?? 0);
      sink = target.openWrite();
      var received = 0;
      await for (final chunk in response.timeout(const Duration(seconds: 30))) {
        if (cancel.cancelled) throw const DownloadCancelled();
        sink.add(chunk);
        received += chunk.length;
        onProgress(received, total);
      }
      await sink.flush();
      await sink.close();
      sink = null;
      if (cancel.cancelled) throw const DownloadCancelled();
      if (total > 0 && received != total) {
        throw const DownloadFailure('O download foi interrompido antes de terminar. Tente novamente.');
      }
    } on DownloadCancelled {
      await _discard(sink, target);
      rethrow;
    } on DownloadFailure {
      await _discard(sink, target);
      rethrow;
    } on FileSystemException catch (e) {
      await _discard(sink, target);
      // ENOSPC (28): sem espaço no armazenamento.
      if (e.osError?.errorCode == 28 || e.message.toLowerCase().contains('no space')) {
        throw const DownloadFailure('Armazenamento insuficiente. Libere espaço no aparelho e tente novamente.', storage: true);
      }
      throw DownloadFailure('Não foi possível gravar o arquivo (${e.message}).');
    } on Exception catch (e) {
      await _discard(sink, target);
      if (cancel.cancelled) throw const DownloadCancelled();
      if (e is SocketException || e is TimeoutException || e is HttpException || e is HandshakeException) {
        throw const DownloadFailure('Conexão perdida durante o download. Verifique a internet e tente novamente.');
      }
      throw DownloadFailure('Falha no download: $e');
    } finally {
      client.close(force: true);
    }
  }

  Future<void> _discard(IOSink? sink, File target) async {
    try {
      await sink?.close();
    } catch (_) {
      // já fechado
    }
    try {
      if (target.existsSync()) await target.delete();
    } on FileSystemException {
      // removido na próxima limpeza
    }
  }
}

// ── Instalação ──────────────────────────────────────────────────────────────────────────
/// O que o Android informa sobre o APK baixado, antes de instalar.
class ApkInspection {
  const ApkInspection({required this.package, required this.versionCode, required this.signatureMatches});
  final String package;
  final int versionCode;

  /// O certificado do APK é o mesmo do aplicativo instalado.
  final bool signatureMatches;
}

abstract class ApkInstaller {
  /// O Android já permite instalar aplicativos desta fonte?
  Future<bool> canInstall();

  /// Abre a tela do sistema onde o usuário autoriza (nunca autoriza por conta própria).
  Future<void> openInstallSettings();
  Future<ApkInspection?> inspect(String path);

  /// Abre o instalador nativo do Android (a confirmação é do sistema).
  Future<void> install(String path);
}

class AndroidApkInstaller implements ApkInstaller {
  static const _channel = MethodChannel('br.com.unionworld/updater');

  @override
  Future<bool> canInstall() async => await _channel.invokeMethod<bool>('canInstall') ?? false;

  @override
  Future<void> openInstallSettings() => _channel.invokeMethod<void>('openInstallSettings');

  @override
  Future<ApkInspection?> inspect(String path) async {
    final data = await _channel.invokeMapMethod<String, dynamic>('inspect', {'path': path});
    if (data == null) return null;
    return ApkInspection(
      package: (data['package'] as String?) ?? '',
      versionCode: (data['versionCode'] as num?)?.toInt() ?? 0,
      signatureMatches: data['signatureMatches'] == true,
    );
  }

  @override
  Future<void> install(String path) => _channel.invokeMethod<void>('install', {'path': path});
}
