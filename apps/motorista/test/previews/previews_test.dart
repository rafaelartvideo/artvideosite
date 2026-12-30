// Gera imagens das telas em build/previews. Só roda quando pedido:
//   flutter test test/previews/previews_test.dart --dart-define=PREVIEWS=true
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/modules/motorista/application/device_ports.dart';
import 'package:motorista_union/modules/motorista/domain/confirm_draft.dart';
import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/modules/motorista/application/permissions.dart';
import 'package:motorista_union/modules/motorista/presentation/home.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/floating_nav.dart';
import 'package:motorista_union/shared/utils/json.dart';

import '../harness.dart';
import '../support.dart';

const _enabled = bool.fromEnvironment('PREVIEWS');
const _png =
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGM4ceYSSYhhVMOohkvDVgMAYCRmH3wesucAAAAASUVORK5CYII=';

/// Fundo liso no lugar do mapa, para não buscar imagens na internet.
class _BlankTiles extends TileProvider {
  @override
  ImageProvider getImage(TileCoordinates coordinates, TileLayer options) => MemoryImage(base64Decode(_png));
}

Future<void> _loadFonts() async {
  final root = Platform.environment['FLUTTER_ROOT']!;
  Future<ByteData> bytes(String name) async =>
      ByteData.sublistView(await File('$root/bin/cache/artifacts/material_fonts/$name').readAsBytes());
  final roboto = FontLoader('Roboto');
  for (final name in ['roboto-regular.ttf', 'roboto-medium.ttf', 'roboto-bold.ttf', 'roboto-black.ttf']) {
    roboto.addFont(bytes(name));
  }
  await roboto.load();
  await (FontLoader('MaterialIcons')..addFont(bytes('materialicons-regular.otf'))).load();
}

const _flores = 'Rua das Flores, 120 - Centro';
const _ipes = 'Avenida dos Ipês, 850 - Jardim Primavera';

Json _job(String id, String order, {String kind = 'pickup', String address = _flores, String name = 'Maria Souza', Json? extra}) =>
    jobJson(id, kind: kind, address: address, orderNumber: order, extra: {
      'customer_name': name,
      'equipment': {
        'type': kind == 'pickup' ? 'TV' : 'Micro-ondas',
        'brand': kind == 'pickup' ? 'Samsung' : 'Electrolux',
        'model': kind == 'pickup' ? '50"' : '31 L',
      },
      ...?extra,
    });

/// A posição das paradas no mapa vem do roteiro montado pelo escritório.
Json _snapshot() => {
  ...snapshotJson(started: true, jobs: _jobs()),
  'plan': {
    'stops': [
      {'id': 'a', 'latitude': -23.550, 'longitude': -46.633},
      {'id': 'b', 'latitude': -23.550, 'longitude': -46.633},
      {'id': 'c', 'latitude': -23.561, 'longitude': -46.655},
    ],
  },
};

/// Na prévia, os estilos do tema sem família precisam apontar para a Roboto carregada.
ThemeData _theme(Brightness brightness) {
  final base = buildTheme(brightness);
  return base.copyWith(
    appBarTheme: base.appBarTheme.copyWith(titleTextStyle: base.appBarTheme.titleTextStyle?.copyWith(fontFamily: 'Roboto')),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: base.outlinedButtonTheme.style?.copyWith(
        textStyle: const WidgetStatePropertyAll(TextStyle(fontFamily: 'Roboto', fontWeight: FontWeight.w600)),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: base.filledButtonTheme.style?.copyWith(
        textStyle: const WidgetStatePropertyAll(TextStyle(fontFamily: 'Roboto', fontSize: 14, fontWeight: FontWeight.w700)),
      ),
    ),
  );
}

List<Json> _jobs() => [
  _job('a', '1042'),
  _job('b', '1038', kind: 'delivery', extra: {'collect_payment': true}),
  _job('c', '1051', address: _ipes, name: 'João Pereira'),
];

void main() {
  late Directory dir;
  late Harness h;
  late Directory out;

  if (!_enabled) {
    test('prévias desligadas', () {}, skip: 'Use --dart-define=PREVIEWS=true para gerar as imagens.');
    return;
  }

  setUpAll(() async {
    await _loadFonts();
    out = Directory('build/previews')..createSync(recursive: true);
  });

  setUp(() {
    dir = Directory.systemTemp.createTempSync('previews_');
    h = Harness(dir);
  });

  tearDown(() {
    try {
      dir.deleteSync(recursive: true);
    } on FileSystemException {
      // Windows pode segurar a pasta por um instante.
    }
  });

  final boundary = GlobalKey();

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> shot(WidgetTester tester, String name) async {
    await settle(tester);
    final render = boundary.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    await tester.runAsync(() async {
      final image = await render.toImage(pixelRatio: 2);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      File('${out.path}/$name.png').writeAsBytesSync(data!.buffer.asUint8List());
    });
  }

  Future<MotoristaController> open(WidgetTester tester, Brightness brightness, {Size size = const Size(393, 852)}) async {
    tester.view.physicalSize = size * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final c = (await tester.runAsync(h.build))!;
    final services = (await tester.runAsync(h.services))!;
    await tester.pumpWidget(
      RepaintBoundary(
        key: boundary,
        child: AppScope(
          services: services,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: _theme(brightness),
            home: HomeShell(controller: c, tileProvider: _BlankTiles()),
          ),
        ),
      ),
    );
    await settle(tester);
    return c;
  }

  Future<void> tab(WidgetTester tester, String label) async {
    await tester.tap(find.descendant(of: find.byType(FloatingNavBar), matching: find.byTooltip(label)));
    await settle(tester);
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder.first);
    await settle(tester);
    await tester.tap(finder.first);
    await settle(tester);
  }

  Future<void> back(WidgetTester tester) async {
    tester.state<NavigatorState>(find.byType(Navigator).first).pop();
    await settle(tester);
  }

  for (final brightness in Brightness.values) {
    final theme = brightness == Brightness.dark ? 'escuro' : 'claro';

    testWidgets('referências ($theme)', (tester) async {
      h.location.fix = LocationFix(latitude: -10.947, longitude: -37.073, accuracy: 6, at: DateTime.now());
      final started = DateTime.now().subtract(const Duration(hours: 2, minutes: 35));
      Json job(String id, String order, String address, {String kind = 'delivery'}) => jobJson(
        id,
        kind: kind,
        address: address,
        orderNumber: order,
        extra: {
          'customer_name': 'Carlos Santos',
          'equipment': {'type': 'Smart TV', 'brand': 'Samsung', 'model': '55"', 'serial_number': '0XJ3HNA400123B'},
        },
      );
      const street = 'Rua Exemplo, 120 – Centro, Aracaju';
      h.backend.snap = {
        ...snapshotJson(
          started: true,
          jobs: [
            job('a', '722', street),
            job('b', '715', 'Av. Principal, 456 – Bairro Novo, Aracaju', kind: 'pickup'),
            job('c', '709', 'Rua das Acácias, 80 – Jardins, Aracaju'),
            job('d', '698', 'Rua Sergipe, 12 – Siqueira Campos, Aracaju'),
          ],
        ),
        'shift': {'id': 'shift-1', 'start_pending': false, 'started_at': started.toUtc().toIso8601String()},
        'vehicle': {'name': 'Nissan March', 'plate': 'QKV-3609'},
      };
      h.backend.profile = {
        'deliveries': 126,
        'pickups': 84,
        'active_since': DateTime.now().subtract(const Duration(days: 245)).toUtc().toIso8601String(),
      };
      final c = await open(tester, brightness, size: const Size(412, 915));
      await shot(tester, 'ref-jornada-$theme');
      await tap(tester, find.widgetWithText(FilledButton, 'Confirmar entrega'));
      await shot(tester, 'ref-confirmar-$theme');
      await back(tester);
      // Com um rascunho: miniaturas das evidências e o quadro para adicionar.
      final stop = c.journey!.stops.firstWhere((s) => s.id == 'a');
      final photo = File('${dir.path}/prova.png')..writeAsBytesSync(base64Decode(_png));
      await tester.runAsync(
        () => c.saveDraft(stop, ConfirmDraft(recipient: 'João Pereira', evidences: [DraftFile(photo.path)])),
      );
      await tap(tester, find.widgetWithText(FilledButton, 'Confirmar entrega'));
      await shot(tester, 'ref-confirmar-rascunho-$theme');
      await back(tester);
      await tab(tester, 'Perfil');
      await shot(tester, 'ref-perfil-$theme');
      c.dispose();
    });

    testWidgets('pagamento na entrega ($theme)', (tester) async {
      h.backend.snap = {
        ...snapshotJson(
          started: true,
          jobs: [
            _job('a', '722', kind: 'delivery', extra: {
              'collect_payment': true,
              'payment_amount': 450,
              'payment_cash_amount': 420,
              'payment_max_installments': 3,
            }),
          ],
        ),
        'payment_methods': [
          {'id': 'pix', 'name': 'Pix', 'type': 'pix'},
          {'id': 'cc', 'name': 'Cartão de crédito', 'type': 'credit_card'},
        ],
      };
      final c = await open(tester, brightness, size: const Size(412, 915));
      await shot(tester, 'pagamento-cartao-$theme');
      await tap(tester, find.widgetWithText(FilledButton, 'Confirmar entrega'));
      await tester.ensureVisible(find.text('Forma de pagamento *'));
      await shot(tester, 'pagamento-confirmar-$theme');
      c.dispose();
    });

    testWidgets('permissões e sem internet ($theme)', (tester) async {
      h.backend.snap = _snapshot();
      h.permissions.report = const PermissionReport(
        serviceEnabled: true,
        location: true,
        background: false,
        notifications: false,
        batteryUnrestricted: false,
      );
      final c = await open(tester, brightness);
      if (find.text('Continuar').evaluate().isNotEmpty) {
        await shot(tester, '12-permissoes-$theme');
        await back(tester);
      }
      h.backend.offline = true;
      await tester.runAsync(c.refresh);
      await shot(tester, '13-sem-comunicacao-$theme');
      h.backend.offline = false;
      await tester.runAsync(c.refresh);
      c.dispose();
    });

    testWidgets('jornada, confirmação, ocorrência e despesas ($theme)', (tester) async {
      h.backend.snap = _snapshot();
      h.backend.expenseRows = [
        {'id': 'e1', 'category': 'fuel', 'amount': 150.0, 'description': 'Abastecimento', 'created_at': '2026-12-22T11:20:00Z'},
        {'id': 'e2', 'category': 'toll', 'amount': 12.5, 'description': 'Pedágio', 'created_at': '2026-12-22T11:40:00Z'},
      ];
      final c = await open(tester, brightness);
      await shot(tester, '01-jornada-$theme');

      await tester.drag(find.byType(ListView).first, const Offset(0, -420));
      await shot(tester, '02-equipamentos-menu-recolhido-$theme');

      await tap(tester, find.widgetWithText(FilledButton, 'Confirmar entrega'));
      await shot(tester, '03-confirmar-entrega-$theme');
      await tap(tester, find.text('Adicionar\nfoto ou vídeo'));
      await shot(tester, '04-adicionar-evidencia-$theme');
      await back(tester);
      await back(tester);

      await tap(tester, find.text('Ocorrência'));
      await shot(tester, '05-ocorrencia-$theme');
      await back(tester);

      await tester.drag(find.byType(ListView).first, const Offset(0, 3000));
      await settle(tester);
      await tap(tester, find.text('Financeiro'));
      await shot(tester, '06-financeiro-$theme');
      await tap(tester, find.text('Despesas da jornada'));
      await shot(tester, '06b-despesas-$theme');
      await back(tester);
      await back(tester);
      await tap(tester, find.text('Rota da jornada'));
      await shot(tester, '06c-rota-$theme');
      await back(tester);
      c.dispose();
    });

    testWidgets('1.9.6: cliente, foto e situação das paradas ($theme)', (tester) async {
      const labelPath = 'orders/demo/etiqueta.png';
      final label = (await tester.runAsync(() async {
        final recorder = ui.PictureRecorder();
        final canvas = Canvas(recorder);
        canvas.drawRect(const Rect.fromLTWH(0, 0, 160, 160), Paint()..color = const Color(0xFFF4F1E8));
        final ink = Paint()..color = const Color(0xFF111827);
        for (var i = 0; i < 26; i++) {
          canvas.drawRect(Rect.fromLTWH(16 + i * 5.0, 90, i.isEven ? 3 : 1.5, 46), ink);
        }
        canvas.drawRect(const Rect.fromLTWH(16, 24, 110, 14), ink);
        canvas.drawRect(const Rect.fromLTWH(16, 50, 76, 9), ink);
        final image = await recorder.endRecording().toImage(160, 160);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        final bytes = data!.buffer.asUint8List();
        await LabelCache(Directory('${dir.path}/labels')).save(labelPath, bytes);
        return bytes;
      }))!;
      expect(label, isNotEmpty);
      const beco = 'Travessa do Sol, 45 - Atalaia';
      const praca = 'Praça da Bandeira, 8 - Centro';
      h.backend.snap = {
        ...snapshotJson(started: true, jobs: [
          jobJson('a', kind: 'delivery', status: 'delivered', address: _flores, orderNumber: '1042', extra: {
            'customer_name': 'Maria Souza',
            'recipient': 'Maria Souza',
            'label_path': labelPath,
            'finished_at': '2026-12-28T13:10:00Z',
            'equipment': {'type': 'Smart TV', 'brand': 'Samsung', 'model': '50"'},
          }),
          jobJson('b', kind: 'delivery', status: 'delivered', address: _ipes, orderNumber: '1038', extra: {'customer_name': 'João Pereira'}),
          jobJson('c', address: _ipes, orderNumber: '1051', extra: {'customer_name': 'João Pereira'}),
          jobJson('d', address: beco, orderNumber: '1060', extra: {'customer_name': 'Ana Lima', 'displacement_at': '2026-12-28T13:30:00Z'}),
          jobJson('e', address: praca, orderNumber: '1062', extra: {'customer_name': 'Pedro Alves'}),
        ]),
        'plan': {
          'stops': [
            {'id': 'a', 'latitude': -23.548, 'longitude': -46.636},
            {'id': 'b', 'latitude': -23.553, 'longitude': -46.630},
            {'id': 'c', 'latitude': -23.553, 'longitude': -46.630},
            {'id': 'd', 'latitude': -23.556, 'longitude': -46.640},
            {'id': 'e', 'latitude': -23.546, 'longitude': -46.627},
          ],
        },
      };
      final c = await open(tester, brightness);
      await shot(tester, '196-01-jornada-$theme');
      await tab(tester, 'Mapa');
      await tester.runAsync(() => precacheImage(
        ResizeImage(FileImage(LabelCache(Directory('${dir.path}/labels')).cached(labelPath)!), width: 140),
        tester.element(find.byType(FloatingNavBar)),
      ));
      await shot(tester, '196-02-mapa-$theme');
      await tester.drag(find.byType(ListView).last, const Offset(0, -420));
      await shot(tester, '196-03-mapa-lista-$theme');
      c.dispose();
    });

    testWidgets('mapa, histórico, perfil e ajustes ($theme)', (tester) async {
      h.backend.snap = _snapshot();
      h.backend.historyRows = [
        {
          'id': 'h1',
          'vehicle_name': 'Fiorino',
          'plate': 'ABC1D23',
          'started_at': '2026-12-19T16:13:00Z',
          'ended_at': '2026-12-23T21:33:00Z',
          'gps_distance_km': 64.2,
        },
        {
          'id': 'h2',
          'vehicle_name': 'Fiorino',
          'plate': 'ABC1D23',
          'started_at': '2026-12-18T11:00:00Z',
          'ended_at': '2026-12-18T19:30:00Z',
          'gps_distance_km': 38.0,
        },
        {'id': 'h3', 'vehicle_name': 'Saveiro', 'plate': 'XYZ9K87', 'ended_at': '2026-12-15T13:00:00Z', 'cancel_reason': 'Cliente ausente'},
      ];
      h.backend.detail = {
        'shift': {'started_at': '2026-12-18T11:00:00Z', 'ended_at': '2026-12-18T19:30:00Z', 'gps_distance_km': 38.0},
        'vehicle_name': 'Fiorino',
        'plate': 'ABC1D23',
        'jobs': [
          {
            'id': 'x',
            'kind': 'pickup',
            'status': 'received',
            'order_number': 1012,
            'address': _flores,
            'arrived_at': '2026-12-18T12:00:00Z',
            'collected_at': '2026-12-18T12:15:00Z',
            'recipient': 'Maria Souza',
            'pickup_equipment': 'TV · LG · 43"',
          },
        ],
        'expenses': [
          {'id': 'e9', 'description': 'Abastecimento', 'amount': 120.0},
        ],
        'expenses_total': 120.0,
      };
      h.backend.extras = {
        'jobs': <Json>[
          {'id': 'x', 'customer_name': 'Maria Souza', 'equipment': {'type': 'TV', 'brand': 'LG', 'model': '43"'}},
        ],
        'media': [
          {'job_id': 'x', 'kind': 'pickup_evidence', 'bucket': 'logistics-evidence', 'path': 'a.jpg', 'mime_type': 'image/jpeg'},
        ],
        'receipts': [
          {'expense_id': 'e9', 'path': 'r.jpg'},
        ],
      };
      final c = await open(tester, brightness);
      await tab(tester, 'Mapa');
      await shot(tester, '07-mapa-$theme');
      await tab(tester, 'Histórico');
      await shot(tester, '08-historico-$theme');
      await tap(tester, find.textContaining('38,0 km'));
      await shot(tester, '09-historico-detalhe-$theme');
      await back(tester);
      await tab(tester, 'Perfil');
      await shot(tester, '10-perfil-$theme');
      await tap(tester, find.text('Meu veículo'));
      await shot(tester, '10b-meu-veiculo-$theme');
      await back(tester);
      await tap(tester, find.text('Ajuda e suporte'));
      await shot(tester, '10c-ajuda-$theme');
      await back(tester);
      await tap(tester, find.byTooltip('Ajustes'));
      await shot(tester, '11-ajustes-$theme');
      await back(tester);
      c.dispose();
    });
  }
}
