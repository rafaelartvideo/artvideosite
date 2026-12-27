import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Uma versão publicada do aplicativo.
class ReleaseEntry {
  const ReleaseEntry({
    required this.version,
    required this.build,
    required this.url,
    this.sha256 = '',
    this.size,
    this.publishedAt,
    this.changes = const [],
  });

  final String version;

  /// `versionCode` do Android: é ele que decide qual versão é mais nova.
  final int build;
  final String url;
  final String sha256;

  /// Tamanho do APK em bytes (quando informado).
  final int? size;
  final DateTime? publishedAt;
  final List<String> changes;

  /// Só aceita link HTTPS do repositório oficial de releases.
  static bool trustedUrl(String url) {
    final uri = Uri.tryParse(url);
    return uri != null && uri.scheme == 'https' && uri.host == 'github.com' && uri.path.startsWith('/$releaseRepository/');
  }

  static ReleaseEntry? parse(Object? body, {String? fallbackUrl}) {
    final data = asJson(body);
    final build = (data['build'] as num?)?.toInt();
    if (build == null || build <= 0) return null;
    final url = str(data['url'], fallbackUrl ?? apkDownloadUrl);
    if (!trustedUrl(url)) return null;
    final raw = data['changes'];
    final changes = raw is List
        ? [for (final c in raw) if (c.toString().trim().isNotEmpty) c.toString().trim()]
        : [if (str(data['notes']).isNotEmpty) str(data['notes'])];
    final sha = str(data['sha256']).toLowerCase();
    return ReleaseEntry(
      version: str(data['version']),
      build: build,
      url: url,
      sha256: RegExp(r'^[0-9a-f]{64}$').hasMatch(sha) ? sha : '',
      size: (data['size'] as num?)?.toInt(),
      publishedAt: parseDate(data['published_at']),
      changes: changes,
    );
  }

  Json toJson() => {
    'version': version,
    'build': build,
    'url': url,
    'sha256': sha256,
    'size': size,
    'published_at': publishedAt?.toUtc().toIso8601String(),
    'changes': changes,
  };
}

/// Conteúdo de `latest.json` (endereço estável da release fixa).
///
/// Compatível com o formato antigo (`version`, `build`, `url`, `sha256`, `notes`): os campos
/// novos são opcionais. `mandatory` e `min_supported_build` são controlados remotamente (pelo
/// workflow de publicação) e só devem ser usados para incompatibilidade crítica ou segurança.
class UpdateManifest {
  const UpdateManifest({
    required this.latest,
    this.history = const [],
    this.mandatory = false,
    this.minSupportedBuild = 0,
    this.reason = '',
  });

  final ReleaseEntry latest;

  /// Versões publicadas, da mais nova para a mais antiga (inclui a mais recente).
  final List<ReleaseEntry> history;
  final bool mandatory;
  final int minSupportedBuild;
  final String reason;

  static UpdateManifest? parse(Object? body) {
    final data = asJson(body);
    final package = str(data['package']);
    if (package.isNotEmpty && package != appPackage) return null;
    final latest = ReleaseEntry.parse(data);
    if (latest == null) return null;
    final seen = <int>{};
    final history = <ReleaseEntry>[
      for (final raw in [data, ...rows(data['history'])])
        if (ReleaseEntry.parse(raw, fallbackUrl: versionedUrl(raw)) case final entry? when seen.add(entry.build)) entry,
    ]..sort((a, b) => b.build.compareTo(a.build));
    return UpdateManifest(
      latest: latest,
      history: history,
      mandatory: data['mandatory'] == true,
      minSupportedBuild: (data['min_supported_build'] as num?)?.toInt() ?? 0,
      reason: str(data['reason']),
    );
  }

  static String? versionedUrl(Json raw) {
    final build = (raw['build'] as num?)?.toInt();
    final version = str(raw['version']);
    if (build == null || version.isEmpty) return null;
    return 'https://github.com/$releaseRepository/releases/download/$releaseTag/UnionMotorista-$version-b$build.apk';
  }

  ReleaseEntry? entryForBuild(int build) {
    for (final e in history) {
      if (e.build == build) return e;
    }
    return null;
  }

  Json toJson() => {
    ...latest.toJson(),
    'package': appPackage,
    'mandatory': mandatory,
    'min_supported_build': minSupportedBuild,
    'reason': reason,
    'history': [for (final e in history) e.toJson()],
  };
}
