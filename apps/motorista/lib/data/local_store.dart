import 'dart:convert';
import 'dart:io';

import '../core/json.dart';

/// Armazenamento local de documentos JSON (cache da jornada, fila de envio, preferências).
abstract class LocalStore {
  Future<Json?> read(String name);
  Future<void> write(String name, Json data);
  Future<void> delete(String name);

  /// Pasta para arquivos binários (fotos pendentes, etiquetas em cache).
  Directory get filesDir;
}

/// Implementação em arquivos. A gravação é atômica (arquivo temporário + renomeação), para a
/// fila de envio nunca ficar corrompida se o aparelho desligar no meio.
class FileLocalStore implements LocalStore {
  FileLocalStore(this.root) {
    root.createSync(recursive: true);
  }

  final Directory root;

  @override
  Directory get filesDir => root;

  File _file(String name) => File('${root.path}${Platform.pathSeparator}${_safe(name)}.json');
  static String _safe(String name) => name.replaceAll(RegExp(r'[^A-Za-z0-9_.-]'), '_');

  @override
  Future<Json?> read(String name) async {
    final file = _file(name);
    try {
      if (!await file.exists()) return null;
      return asJson(jsonDecode(await file.readAsString()));
    } on FormatException {
      return null; // arquivo ilegível: descartado, nunca derruba o aplicativo
    } on FileSystemException {
      return null;
    }
  }

  @override
  Future<void> write(String name, Json data) async {
    final file = _file(name);
    final temp = File('${file.path}.tmp');
    await temp.writeAsString(jsonEncode(data), flush: true);
    await temp.rename(file.path);
  }

  @override
  Future<void> delete(String name) async {
    final file = _file(name);
    if (await file.exists()) await file.delete();
  }
}

/// Memória, para testes.
class MemoryLocalStore implements LocalStore {
  MemoryLocalStore(this.filesDir);
  final Map<String, Json> _data = {};

  @override
  final Directory filesDir;

  @override
  Future<Json?> read(String name) async {
    final value = _data[name];
    return value == null ? null : asJson(jsonDecode(jsonEncode(value)));
  }

  @override
  Future<void> write(String name, Json data) async => _data[name] = asJson(jsonDecode(jsonEncode(data)));

  @override
  Future<void> delete(String name) async => _data.remove(name);
}
