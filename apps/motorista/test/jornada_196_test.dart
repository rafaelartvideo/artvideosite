import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';

void main() {
  group('cache da etiqueta', () {
    late Directory dir;
    setUp(() => dir = Directory.systemTemp.createTempSync('labels_'));
    tearDown(() => dir.deleteSync(recursive: true));

    test('caminho longo não estoura o limite do nome de arquivo do Android', () async {
      final cache = LabelCache(dir);
      final long = 'orders/${'a' * 205}.webp';
      final other = 'orders/${'a' * 204}b.webp';
      expect(cache.fileFor(long).uri.pathSegments.last.length, lessThan(255));
      expect(cache.fileFor(long).path, isNot(cache.fileFor(other).path));
      await cache.save(long, [1, 2, 3]);
      expect(cache.cached(long), isNotNull);
      await cache.prune({long});
      expect(cache.cached(long), isNotNull);
    });

    test('caminho curto mantém o nome já gravado nos aparelhos', () {
      final name = LabelCache(dir).fileFor('orders/x.jpg').uri.pathSegments.last;
      expect(name, 'b3JkZXJzL3guanBn.jpg');
    });
  });
}
