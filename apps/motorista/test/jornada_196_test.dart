import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/domain/journey.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';

import 'support.dart';

Stop _stop(String id, {String status = 'assigned', Map<String, dynamic>? extra}) =>
    Stop.fromJson(jobJson(id, status: status, extra: extra));

void main() {
  group('situação do endereço', () {
    test('pendente, em andamento, parcial, concluída e cancelada', () {
      expect(stopProgress([_stop('a'), _stop('b', status: 'loaded')]), StopProgress.pending);
      expect(stopProgress([_stop('a', status: 'arrived')]), StopProgress.inProgress);
      expect(stopProgress([_stop('a', extra: {'displacement_at': '2026-12-28T12:00:00Z'})]), StopProgress.inProgress);
      expect(stopProgress([_stop('a', status: 'delivered'), _stop('b')]), StopProgress.partial);
      expect(stopProgress([_stop('a', status: 'cancelled')]), StopProgress.cancelled);
    });

    test('só conclui com todas as operações; cancelada não é obrigatória', () {
      expect(stopProgress([_stop('a', status: 'delivered'), _stop('b', status: 'collected')]), StopProgress.done);
      expect(stopProgress([_stop('a', status: 'received'), _stop('b', status: 'cancelled')]), StopProgress.done);
    });
  });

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
