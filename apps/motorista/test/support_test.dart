import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/shared/formatters/format.dart';
import 'package:motorista_union/core/network/error_class.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide toDouble;

void main() {
  group('classificação de erros', () {
    test('rede e tempo esgotado ficam na fila', () {
      expect(classifyError(const SocketException('x')), ErrorClass.network);
      expect(classifyError(TimeoutException('x')), ErrorClass.network);
      expect(classifyError(http.ClientException('x')), ErrorClass.network);
    });

    test('sessão inválida pausa a fila', () {
      expect(classifyError(const PostgrestException(message: 'JWT expired', code: 'PGRST301')), ErrorClass.auth);
      expect(classifyError(const AuthException('invalid', statusCode: '401')), ErrorClass.auth);
    });

    test('regra de negócio é recusada e não repete', () {
      expect(classifyError(const PostgrestException(message: 'Este equipamento ainda não foi liberado para entrega.', code: 'P0001')), ErrorClass.rejected);
      expect(friendlyMessage(const PostgrestException(message: 'Texto do servidor', code: 'P0001')), 'Texto do servidor');
    });

    test('duplicidade conta como sucesso', () {
      expect(isDuplicate(const PostgrestException(message: 'dup', code: '23505')), isTrue);
      expect(isDuplicate(const StorageException('The resource already exists', statusCode: '409')), isTrue);
      expect(isDuplicate(const PostgrestException(message: 'x', code: 'P0001')), isFalse);
    });
  });

  group('atualização do aplicativo', () {
    test('aceita só link https do repositório de releases', () {
      final ok = UpdateInfo.parse({
        'version': '1.2.0',
        'build': 12,
        'url': 'https://github.com/rafaelartvideo/artvideosite/releases/download/union-motorista-app/UnionMotorista.apk',
      });
      expect(ok?.build, 12);
      expect(UpdateInfo.parse({'build': 3, 'url': 'http://github.com/rafaelartvideo/artvideosite/x.apk'}), isNull);
      expect(UpdateInfo.parse({'build': 3, 'url': 'https://exemplo.com/app.apk'}), isNull);
      expect(UpdateInfo.parse({'version': '1'}), isNull);
    });

    test('sem url usa o link padrão da release', () {
      expect(UpdateInfo.parse({'version': '1', 'build': 2})?.url, contains('/releases/download/union-motorista-app/'));
    });
  });

  group('armazenamento local', () {
    test('grava e lê documentos; arquivo corrompido não derruba o app', () async {
      final dir = await Directory.systemTemp.createTemp('store_test_');
      addTearDown(() => dir.delete(recursive: true));
      final store = FileLocalStore(dir);
      await store.write('a/b', {'x': 1});
      expect((await store.read('a/b'))?['x'], 1);
      await File('${dir.path}/ruim.json').writeAsString('{quebrado');
      expect(await store.read('ruim'), isNull);
      await store.delete('a/b');
      expect(await store.read('a/b'), isNull);
    });

    test('etiquetas: guarda, lê e remove as que saíram da jornada', () async {
      final dir = await Directory.systemTemp.createTemp('label_test_');
      addTearDown(() => dir.delete(recursive: true));
      final cache = LabelCache(dir);
      await cache.save('org/job/a.jpg', [1, 2, 3]);
      await cache.save('org/job/b.jpg', [4]);
      expect(cache.cached('org/job/a.jpg'), isNotNull);
      await cache.prune({'org/job/a.jpg'});
      expect(cache.cached('org/job/b.jpg'), isNull);
      expect(cache.cached('org/job/a.jpg'), isNotNull);
    });
  });

  test('formatação em português', () {
    expect(formatDuration(const Duration(hours: 2, minutes: 5)), '2 h 05 min');
    expect(formatDuration(const Duration(minutes: 9)), '9 min');
    expect(digitsOnly('(11) 99999-0000'), '11999990000');
  });
}
