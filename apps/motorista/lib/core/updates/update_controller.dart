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
/// - Instala em qualquer momento, inclusive com jornada em andamento; antes de abrir o instalador,
///   os módulos gravam no aparelho o que ainda está em andamento.
class UpdateController extends ChangeNotifier {
  UpdateController({
    required this.source,
    required this.downloader,
    required this.installer,
    required this.local,
    required this.directory,
    required this.installedBuild,
    required this.installedVersion,
    this.notice,
    this.beforeInstall,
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

  /// Aviso a mostrar antes de instalar (ex.: o GPS para por instantes). Nunca impede.
  final String? Function()? notice;

  /// Chamado antes de abrir o instalador, para gravar o que está em memória.
  final Future<void> Function()? beforeInstall;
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
  CancelToken? _cancel;
  bool _online = true;
  bool _deferred = false;

  // ── Leitura ───────────────────────────────────────────────────────────────────────────
  ReleaseEntry? get available {
    final latest = manifest?.latest;
    return latest != null && latest.build > installedBuild ? latest : null;
  }

  bool get hasUpdate => available != null;

  /// Obrigatória: decidida remotamente (`mandatory` ou `min_supported_build`).
  bool get mandatory => hasUpdate && (manifest!.mandatory || installedBuild < manifest!.minSupportedBuild);
  String get mandatoryReason => manifest?.reason ?? '';

  /// Pode ser adiada: opcional, ou obrigatória que não dá para baixar agora (sem internet ou
  /// com o download falhando) enquanto há uma operação em andamento. O motorista não fica preso.
  bool get deferrable => !mandatory || (installNotice != null && (!_online || stage == UpdateStage.failed));

  /// Mudança de rede informada pelo sistema. Com a conexão de volta, consulta de novo e a
  /// atualização obrigatória adiada volta a aparecer.
  Future<void> setOnline(bool up) async {
    if (_disposed || up == _online) return;
    _online = up;
    if (up) {
      _deferred = false;
      if (stage == UpdateStage.failed) stage = UpdateStage.idle;
    }
    notifyListeners();
    if (up) await onResume();
  }

  String? get installNotice => notice?.call();
  bool get busy => const {UpdateStage.checking, UpdateStage.downloading, UpdateStage.verifying}.contains(stage);
  double get progress => total > 0 ? (received / total).clamp(0.0, 1.0) : 0;
  int get percent => (progress * 100).floor();

  /// Novidades da versão instalada (do histórico publicado).
  List<String> get installedChanges => manifest?.entryForBuild(installedBuild)?.changes ?? const [];
  List<ReleaseEntry> get history => manifest?.history ?? const [];

  /// A tela deve abrir o modal agora? Opcional: uma vez por versão e por abertura do app.
  /// Obrigatória: sempre, salvo quando adiada por falta de internet durante uma operação.
  bool get shouldPrompt {
    if (!hasUpdate) return false;
    if (mandatory) return !(_deferred && installNotice != null);
    return !_dismissed.contains(available!.build);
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
      // Só uma consulta que respondeu conta: a que falhou é refeita na volta da conexão.
      if (fetched != null) lastCheckAt = _clock();
      if (fetched == null) {
        if (manual) _setFailed('Não foi possível consultar as atualizações. Verifique a internet.');
        return UpdateCheckResult.failed;
      }
      manifest = fetched;
      await local.write('update_manifest', fetched.toJson());
      if (manual) {
        _dismissed.remove(fetched.latest.build);
      }
      if (stage == UpdateStage.checking || stage == UpdateStage.failed) stage = UpdateStage.idle;
      return hasUpdate ? UpdateCheckResult.available : UpdateCheckResult.upToDate;
    } finally {
      _checking = false;
      notifyListeners();
    }
  }

  /// "Mais tarde": a atualização opcional não volta a abrir sozinha nesta abertura.
  void dismiss() {
    final entry = available;
    if (entry == null) return;
    if (!mandatory) {
      _dismissed.add(entry.build);
    } else if (deferrable) {
      _deferred = true;
    }
    if (stage == UpdateStage.failed) stage = UpdateStage.idle;
    notifyListeners();
  }

  // ── Baixar e instalar ─────────────────────────────────────────────────────────────────
  File _apk(ReleaseEntry e) => File('${directory.path}${Platform.pathSeparator}UnionWorld-${e.build}.apk');

  Future<void> startUpdate() async {
    final entry = available;
    if (entry == null || busy) return;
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
      await beforeInstall?.call();
    } catch (_) {
      _setFailed('Não foi possível guardar os registros neste aparelho. Libere espaço e tente novamente.');
      return;
    }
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
