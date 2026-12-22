import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/utils/json.dart';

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

/// Atualização do aplicativo: um único mecanismo para todos os módulos.
class UpdateController extends ChangeNotifier {
  UpdateController({required this.port, required this.installedBuild, required this.installedVersion});
  final UpdatePort port;
  final int installedBuild;
  final String installedVersion;

  UpdateInfo? info;
  bool _checkedThisSession = false;
  SessionController? _session;

  bool get available => info != null && info!.build > installedBuild;

  /// Verifica uma vez por sessão, quando o usuário chega à tela principal.
  void attach(SessionController session) {
    _session = session..addListener(_onSession);
  }

  void _onSession() {
    final phase = _session?.phase;
    if (phase == SessionPhase.signedOut) _checkedThisSession = false;
    if (phase == SessionPhase.ready && !_checkedThisSession) {
      _checkedThisSession = true;
      check();
    }
  }

  Future<void> check() async {
    info = await port.latest();
    notifyListeners();
  }

  @override
  void dispose() {
    _session?.removeListener(_onSession);
    super.dispose();
  }
}
