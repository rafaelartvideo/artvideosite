import 'dart:async';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/core/updates/update_manifest.dart';
import 'package:motorista_union/core/updates/update_ports.dart';

enum UpdateStage { idle, checking, downloading, verifying, awaitingPermission, readyToInstall, installing, failed }

enum UpdateCheckResult { available, upToDate, failed }

/// Atualização do aplicativo, parte do núcleo: funciona para qualquer usuário, empresa ou módulo.
///
/// - Compara pelo `versionCode` (build), nunca só pelo nome da versão.
/// - Baixa o APK dentro do aplicativo, confere SHA-256, pacote, versionCode e assinatura e só
///   então abre o instalador nativo do Android (a confirmação e a autorização de instalar de
///   fontes externas continuam sendo do sistema).
/// - Nunca instala com uma jornada em andamento (nem em atualização obrigatória).
class UpdateController extends ChangeNotifier {
  UpdateController({
    required this.source,
    required this.downloader,
    required this.installer,
    required this.local,
    required this.directory,
    required this.installedBuild,
    required this.installedVersion,
    this.blocker,
    this.checkInterval = const Duration(minutes: 30),
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  final ManifestSource source;
  final ApkDownloader downloader;
  final ApkInstaller installer;
  final LocalStore local;

  /// Pasta dos arquivos baixados (dentro do cache do aplicativo).
  final Directory directory;
  final int installedBuild;
  final String installedVersion;

  /// Motivo pelo qual não se pode instalar agora (jornada ativa); `null` quando pode.
  final String? Function()? blocker;
  final Duration checkInterval;
  final DateTime Function() _clock;

  UpdateManifest? manifest;
  DateTime? lastCheckAt;
  UpdateStage stage = UpdateStage.idle;
  int received = 0;
  int total = 0;
  String error = '';
  bool _disposed = false;
  bool _checking = false;
  final Set<int> _dismissed = {};
  DateTime? _snoozedUntil;
  CancelToken? _cancel;

  // ── Leitura ───────────────────────────────────────────────────────────────────────────
  ReleaseEntry? get available {
    final latest = manifest?.latest;
    return latest != null && latest.build > installedBuild ? latest : null;
  }

  bool get hasUpdate => available != null;

  /// Obrigatória: decidida remotamente (`mandatory` ou `min_supported_build`).
  bool get mandatory => hasUpdate && (manifest!.mandatory || installedBuild < manifest!.minSupportedBuild);
  String get mandatoryReason => manifest?.reason ?? '';

  String? get installBlocker => blocker?.call();
  bool get busy => const {UpdateStage.checking, UpdateStage.downloading, UpdateStage.verifying}.contains(stage);
  double get progress => total > 0 ? (received / total).clamp(0.0, 1.0) : 0;
  int get percent => (progress * 100).floor();

  /// Novidades da versão instalada (do histórico publicado).
  List<String> get installedChanges => manifest?.entryForBuild(installedBuild)?.changes ?? const [];
  List<ReleaseEntry> get history => manifest?.history ?? const [];

  /// A tela deve abrir o modal agora? Opcional: uma vez por versão e por abertura do app.
  /// Obrigatória: sempre, exceto enquanto uma jornada impede a instalação (aí o usuário volta à
  /// jornada e o aviso reaparece depois).
  bool get shouldPrompt {
    if (!hasUnsnoozedUpdate) return false;
    if (mandatory) return true;
    return !_dismissed.contains(available!.build);
  }

  bool get hasUnsnoozedUpdate {
    if (!hasUpdate) return false;
    final until = _snoozedUntil;
    return until == null || _clock().isAfter(until);
  }

  // ── Ciclo de vida ─────────────────────────────────────────────────────────────────────
  /// Na abertura do aplicativo: mostra o que já está guardado, limpa arquivos antigos e consulta.
  Future<void> start() async {
    final cached = await local.read('update_manifest');
    if (cached != null) manifest = UpdateManifest.parse(cached);
    await cleanup();
    notifyListeners();
    await check();
  }

  /// Retorno do segundo plano: consulta só se passou o intervalo mínimo.
  Future<void> onResume() async {
    if (stage == UpdateStage.awaitingPermission) {
      await continueInstall();
      return;
    }
    final last = lastCheckAt;
    if (last == null || _clock().difference(last) >= checkInterval) await check();
  }

  Future<UpdateCheckResult> check({bool manual = false}) async {
    if (_checking || busy) return hasUpdate ? UpdateCheckResult.available : UpdateCheckResult.upToDate;
    _checking = true;
    if (manual) {
      stage = UpdateStage.checking;
      notifyListeners();
    }
    try {
      final fetched = await source.fetch();
      lastCheckAt = _clock();
      if (fetched == null) {
        if (manual) _setFailed('Não foi possível consultar as atualizações. Verifique a internet.');
        return UpdateCheckResult.failed;
      }
      manifest = fetched;
      await local.write('update_manifest', fetched.toJson());
      if (manual) {
        _dismissed.remove(fetched.latest.build);
        _snoozedUntil = null;
      }
      if (stage == UpdateStage.checking || stage == UpdateStage.failed) stage = UpdateStage.idle;
      return hasUpdate ? UpdateCheckResult.available : UpdateCheckResult.upToDate;
    } finally {
      _checking = false;
      notifyListeners();
    }
  }

  /// "Mais tarde" (opcional) ou "voltar à jornada" (obrigatória com jornada ativa).
  void dismiss() {
    final entry = available;
    if (entry == null) return;
    if (mandatory) {
      _snoozedUntil = _clock().add(const Duration(minutes: 5));
    } else {
      _dismissed.add(entry.build);
    }
    if (stage == UpdateStage.failed) stage = UpdateStage.idle;
    notifyListeners();
  }

  // ── Baixar e instalar ─────────────────────────────────────────────────────────────────
  File _apk(ReleaseEntry e) => File('${directory.path}${Platform.pathSeparator}UnionWorld-${e.build}.apk');

  Future<void> startUpdate() async {
    final entry = available;
    if (entry == null || busy) return;
    final blocked = installBlocker;
    if (blocked != null) {
      _setFailed(blocked);
      return;
    }
    if (entry.sha256.isEmpty) {
      _setFailed('A publicação não traz o checksum do arquivo; a atualização foi bloqueada por segurança.');
      return;
    }
    final target = _apk(entry);
    error = '';
    received = 0;
    total = entry.size ?? 0;
    try {
      if (!(target.existsSync() && await _sha256(target) == entry.sha256)) {
        stage = UpdateStage.downloading;
        notifyListeners();
        _cancel = CancelToken();
        await downloader.download(
          url: Uri.parse(entry.url),
          target: target,
          expectedSize: entry.size,
          cancel: _cancel!,
          onProgress: (r, t) {
            received = r;
            if (t > 0) total = t;
            notifyListeners();
          },
        );
      }
      stage = UpdateStage.verifying;
      notifyListeners();
      final problem = await _verify(entry, target);
      if (problem != null) {
        await _delete(target);
        _setFailed(problem);
        return;
      }
      await continueInstall();
    } on DownloadCancelled {
      stage = UpdateStage.idle;
      received = 0;
      notifyListeners();
    } on DownloadFailure catch (e) {
      _setFailed(e.message);
    } catch (e) {
      await _delete(target);
      _setFailed('Não foi possível concluir a atualização. Tente novamente.');
    } finally {
      _cancel = null;
    }
  }

  void cancelDownload() => _cancel?.cancel();

  /// Verificações antes de abrir o instalador. Devolve o problema, ou `null` se está tudo certo.
  Future<String?> _verify(ReleaseEntry entry, File file) async {
    if (await _sha256(file) != entry.sha256) {
      return 'O arquivo baixado não confere com o checksum publicado (SHA-256). Ele foi descartado; tente novamente.';
    }
    final info = await installer.inspect(file.path);
    if (info == null) return 'O Android não conseguiu ler o arquivo baixado.';
    if (info.package != appPackage) return 'O arquivo baixado não é do aplicativo Union World. Ele foi descartado.';
    if (info.versionCode != entry.build || info.versionCode <= installedBuild) {
      return 'O arquivo baixado não é a versão anunciada. Ele foi descartado.';
    }
    if (!info.signatureMatches) {
      return 'A assinatura do arquivo não é a do aplicativo instalado. Ele foi descartado e não será instalado.';
    }
    return null;
  }

  /// Pede a autorização do Android quando necessário e abre o instalador nativo.
  Future<void> continueInstall() async {
    final entry = available;
    if (entry == null) return;
    final blocked = installBlocker;
    if (blocked != null) {
      _setFailed(blocked);
      return;
    }
    final file = _apk(entry);
    if (!file.existsSync()) {
      stage = UpdateStage.idle;
      notifyListeners();
      return;
    }
    if (!await installer.canInstall()) {
      stage = UpdateStage.awaitingPermission;
      notifyListeners();
      await installer.openInstallSettings();
      return;
    }
    stage = UpdateStage.installing;
    notifyListeners();
    try {
      await installer.install(file.path);
      stage = UpdateStage.readyToInstall;
    } catch (_) {
      _setFailed('Não foi possível abrir o instalador do Android.');
      return;
    }
    notifyListeners();
  }

  void _setFailed(String message) {
    error = message;
    stage = UpdateStage.failed;
    notifyListeners();
  }

  // ── Arquivos ──────────────────────────────────────────────────────────────────────────
  Future<String> _sha256(File file) async => (await sha256.bind(file.openRead()).first).toString();

  Future<void> _delete(File file) async {
    try {
      if (file.existsSync()) await file.delete();
    } on FileSystemException {
      // removido na próxima limpeza
    }
  }

  /// Remove o que não serve mais: versões já instaladas (ou mais antigas) e downloads parciais.
  Future<void> cleanup() async {
    if (!directory.existsSync()) return;
    await for (final entity in directory.list()) {
      if (entity is! File) continue;
      final name = entity.uri.pathSegments.last;
      final build = int.tryParse(RegExp(r'UnionWorld-(\d+)\.apk$').firstMatch(name)?.group(1) ?? '');
      if (build == null || build <= installedBuild) await _delete(entity);
    }
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _cancel?.cancel();
    super.dispose();
  }
}
