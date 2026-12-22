import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/shared/utils/json.dart';

/// Baixa os bytes de uma imagem pública (trocável nos testes). `null` quando indisponível.
typedef ImageFetcher = Future<List<int>?> Function(Uri uri);

Future<List<int>?> fetchPublicImage(Uri uri) async {
  try {
    final response = await http.get(uri).timeout(const Duration(seconds: 15));
    final type = response.headers['content-type'] ?? '';
    if (response.statusCode != 200 || !type.startsWith('image/')) return null;
    if (response.bodyBytes.isEmpty || response.bodyBytes.length > 2 * 1024 * 1024) return null;
    return response.bodyBytes;
  } on Exception {
    return null;
  }
}

/// Logo de cada empresa do usuário (seletor de empresas e área interna). O identificador do
/// aplicativo é sempre o Union World; o logo da empresa só aparece depois do login.
///
/// As imagens ficam em cache no aparelho (funcionam sem internet) e são apagadas ao sair da conta.
class OrganizationBranding extends ChangeNotifier {
  OrganizationBranding({required this.local, ImageFetcher? fetcher}) : _fetch = fetcher ?? fetchPublicImage;

  final LocalStore local;
  final ImageFetcher _fetch;
  final Map<String, ({String? logo, String? menu})> _paths = {};
  String? _userId;
  int _generation = 0;

  Directory get _dir => Directory('${local.filesDir.path}${Platform.pathSeparator}branding');

  /// Endereço público de um arquivo do bucket de ativos.
  static Uri publicUrl(String path) {
    final encoded = path.split('/').map(Uri.encodeComponent).join('/');
    return Uri.parse('$supabaseUrl/storage/v1/object/public/public-assets/$encoded');
  }

  File _file(String path) =>
      File('${_dir.path}${Platform.pathSeparator}${base64Url.encode(utf8.encode(path)).replaceAll('=', '')}.img');

  /// Arquivo do logo da empresa. [compact] prefere o logo de menu (horizontal, pequeno).
  File? logoFor(String organizationId, {bool compact = false}) {
    final entry = _paths[organizationId];
    if (entry == null) return null;
    for (final path in compact ? [entry.menu, entry.logo] : [entry.logo, entry.menu]) {
      if (path == null) continue;
      final file = _file(path);
      if (file.existsSync()) return file;
    }
    return null;
  }

  /// Carrega o que já está guardado (sem rede) e depois atualiza pelo servidor.
  Future<void> load(String userId, Future<List<Json>> Function() source) async {
    final generation = ++_generation;
    _userId = userId;
    final cached = await local.read('branding_$userId');
    if (generation != _generation) return;
    _apply(cached?['items']);
    notifyListeners();
    try {
      final items = await source();
      if (generation != _generation) return;
      await local.write('branding_$userId', {'items': items});
      _apply(items);
      await _download(generation);
    } catch (_) {
      // Sem rede ou erro: continua com o que já está guardado.
    }
    if (generation == _generation) notifyListeners();
  }

  void _apply(Object? items) {
    _paths
      ..clear()
      ..addEntries([
        for (final row in rows(items))
          if (str(row['organization_id']).isNotEmpty)
            MapEntry(str(row['organization_id']), (
              logo: str(row['logo_path']).isEmpty ? null : str(row['logo_path']),
              menu: str(row['menu_logo_path']).isEmpty ? null : str(row['menu_logo_path']),
            )),
      ]);
  }

  Future<void> _download(int generation) async {
    await _dir.create(recursive: true);
    final wanted = <String>{};
    for (final e in _paths.values) {
      wanted.addAll([?e.logo, ?e.menu]);
    }
    for (final path in wanted) {
      if (generation != _generation) return;
      final file = _file(path);
      if (file.existsSync()) continue;
      final bytes = await _fetch(publicUrl(path));
      if (bytes == null || generation != _generation) continue;
      final temp = File('${file.path}.tmp');
      await temp.writeAsBytes(bytes, flush: true);
      await temp.rename(file.path);
      notifyListeners();
    }
    // Remove logos que não pertencem mais a nenhuma empresa do usuário.
    final keep = {for (final p in wanted) _file(p).path};
    await for (final entity in _dir.list()) {
      if (entity is File && !keep.contains(entity.path)) await entity.delete();
    }
  }

  /// Saída da conta: nenhum logo de empresa fica no aparelho.
  Future<void> clear() async {
    _generation++;
    final uid = _userId;
    _userId = null;
    _paths.clear();
    if (uid != null) await local.deletePrefix('branding_$uid');
    if (await _dir.exists()) await _dir.delete(recursive: true);
    notifyListeners();
  }
}
