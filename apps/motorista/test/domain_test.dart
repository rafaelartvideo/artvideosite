import 'package:flutter_test/flutter_test.dart';
import 'package:motorista_union/domain.dart';

void main() {
  test('coletas e entregas aparecem juntas na ordem do roteiro', () {
    final jobs = <Json>[
      {
        'id': 'b',
        'kind': 'delivery',
        'status': 'assigned',
        'window_start': '2026-12-22T09:00:00Z',
      },
      {
        'id': 'a',
        'kind': 'pickup',
        'status': 'assigned',
        'window_start': '2026-12-22T10:00:00Z',
      },
      {'id': 'c', 'kind': 'pickup', 'status': 'cancelled'},
    ];
    final plan = {
      'stops': [
        {'id': 'a'},
        {'id': 'b'},
      ],
    };
    expect(orderedStops(jobs, plan).map((job) => job['id']), ['a', 'b']);
  });
  test(
    'GPS exige jornada iniciada; espera e encerramento não iniciam serviço',
    () {
      expect(hasJourney(null), isFalse);
      expect(
        hasJourney({
          'shift': {'start_pending': true},
        }),
        isFalse,
      );
      expect(
        hasJourney({
          'shift': {'start_pending': false},
        }),
        isTrue,
      );
    },
  );
  test('a coleta exige recebimento na assistência antes de encerrar', () {
    expect(
      closeAllowed([
        {'status': 'collected'},
      ]),
      isFalse,
    );
    expect(
      closeAllowed([
        {'status': 'received'},
        {'status': 'delivered'},
      ]),
      isTrue,
    );
  });
}
