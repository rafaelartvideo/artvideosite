import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/domain/stop.dart';
import 'package:motorista_union/modules/motorista/domain/stop_rules.dart';
import 'package:motorista_union/modules/motorista/presentation/motorista_widgets.dart';
import 'package:motorista_union/modules/motorista/presentation/stop_map.dart';
import 'package:motorista_union/shared/theme/theme.dart';

import 'support.dart';

/// Regressões vistas em aparelho na 1.9.5: foto no mapa e bolinha da parada.
void main() {
  Stop stop(String status, {String kind = 'delivery', String? displacement}) =>
      Stop.fromJson(jobJson('j-$status-$kind', kind: kind, status: status, extra: {'displacement_at': displacement}));

  test('situação do endereço: só conclui com todos os equipamentos', () {
    expect(addressState([stop('assigned')]), AddressState.pending);
    expect(addressState([stop('assigned', displacement: '2026-12-28T10:00:00Z')]), AddressState.inProgress);
    expect(addressState([stop('arrived')]), AddressState.inProgress);
    expect(addressState([stop('delivered'), stop('assigned')]), AddressState.partial);
    expect(addressState([stop('delivered'), stop('collected', kind: 'pickup')]), AddressState.done);
    expect(addressState([stop('delivered'), stop('cancelled')]), AddressState.done);
    expect(addressState([stop('cancelled')]), AddressState.cancelled);
  });

  testWidgets('bolinha: verde com check quando concluída e cinza quando pendente', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.light),
      home: const Scaffold(body: Column(children: [
        AddressDot(state: AddressState.done, number: 1),
        AddressDot(state: AddressState.pending, number: 2),
      ])),
    ));
    final avatars = tester.widgetList<CircleAvatar>(find.byType(CircleAvatar)).toList();
    expect(avatars[0].backgroundColor, const Color(0xFF157347));
    expect(avatars[1].backgroundColor, const Color(0xFF6B7280));
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
  });

  test('foto, nome e OS aparecem na escala de cidade', () {
    expect(markerDetail(11), MarkerDetail.full);
    expect(markerDetail(9), MarkerDetail.photo);
    expect(markerDetail(8), MarkerDetail.dot);
  });

  test('foto de caminho longo é gravada no cache do aparelho', () async {
    final dir = Directory.systemTemp.createTempSync('labels_');
    addTearDown(() => dir.deleteSync(recursive: true));
    final cache = LabelCache(dir);
    final path = 'org/${'a' * 240}.jpg';
    await cache.save(path, [1, 2, 3]);
    expect(cache.cached(path), isNotNull);
    expect(cache.fileFor(path).uri.pathSegments.last.length, lessThan(100));
  });
}
