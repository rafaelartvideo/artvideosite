import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/app/shell/startup_splash.dart';
import 'package:motorista_union/core/organization/organization_branding.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/brand_widgets.dart';

void main() {
  group('abertura', () {
    Future<void> pump(WidgetTester tester, {required bool ready, required void Function() onFinished, Brightness brightness = Brightness.light}) {
      return tester.pumpWidget(
        MaterialApp(theme: buildTheme(brightness), home: StartupSplash(ready: ready, onFinished: onFinished)),
      );
    }

    testWidgets('toca uma vez, termina em cerca de 1,5 s e avisa o fim', (tester) async {
      var finished = 0;
      await pump(tester, ready: true, onFinished: () => finished++);
      await tester.pump(const Duration(milliseconds: 1000));
      expect(finished, 0);
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pumpAndSettle();
      expect(finished, 1);
    });

    testWidgets('não sai antes de o aplicativo estar pronto, mesmo depois da animação', (tester) async {
      var finished = 0;
      await pump(tester, ready: false, onFinished: () => finished++);
      await tester.pump(const Duration(seconds: 3));
      await tester.pumpAndSettle();
      expect(finished, 0);
      await pump(tester, ready: true, onFinished: () => finished++);
      await tester.pumpAndSettle();
      expect(finished, 1);
    });

    testWidgets('toque pula a animação', (tester) async {
      var finished = 0;
      await pump(tester, ready: true, onFinished: () => finished++);
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tapAt(const Offset(100, 100));
      await tester.pumpAndSettle();
      expect(finished, 1);
    });

    testWidgets('com reduzir animações mostra tudo parado e sai logo que está pronto', (tester) async {
      tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
      addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
      var finished = 0;
      await pump(tester, ready: true, onFinished: () => finished++);
      expect(find.text('Union'), findsNothing, reason: 'o nome é desenhado em um único texto rico');
      await tester.pump();
      await tester.pump();
      expect(finished, 1);
    });

    testWidgets('fundo branco no tema claro e azul-marinho no escuro', (tester) async {
      await pump(tester, ready: false, onFinished: () {});
      expect(tester.widget<Material>(find.descendant(of: find.byType(StartupSplash), matching: find.byType(Material)).first).color, Colors.white);
      await pump(tester, ready: false, onFinished: () {}, brightness: Brightness.dark);
      await tester.pump(const Duration(milliseconds: 400));
      expect(tester.widget<Material>(find.descendant(of: find.byType(StartupSplash), matching: find.byType(Material)).first).color, navy);
    });
  });

  group('logos das empresas', () {
    late Directory dir;
    late FileLocalStore local;
    final fetched = <String>[];
    final bytes = List<int>.generate(32, (i) => i);

    Future<List<int>?> fetcher(Uri uri) async {
      fetched.add(uri.path);
      return bytes;
    }

    setUp(() async {
      dir = await Directory.systemTemp.createTemp('branding_test_');
      local = FileLocalStore(Directory('${dir.path}/store'));
      fetched.clear();
    });

    tearDown(() async {
      try {
        await dir.delete(recursive: true);
      } on FileSystemException {
        // Windows pode manter a pasta aberta por um instante
      }
    });

    Future<List<Map<String, dynamic>>> items() async => [
      {'organization_id': 'org-a', 'organization_name': 'A', 'logo_path': 'logos/a.png', 'menu_logo_path': null},
      {'organization_id': 'org-b', 'organization_name': 'B', 'logo_path': null, 'menu_logo_path': 'logos/b menu.png'},
    ];

    test('baixa o logo de cada empresa, guarda no aparelho e escolhe o compacto para o menu', () async {
      final branding = OrganizationBranding(local: local, fetcher: fetcher);
      await branding.load('u1', items);
      expect(branding.logoFor('org-a'), isNotNull);
      expect(branding.logoFor('org-a', compact: true), isNotNull, reason: 'sem logo de menu cai no logo principal');
      expect(branding.logoFor('org-b'), isNotNull, reason: 'sem logo principal cai no de menu');
      expect(branding.logoFor('org-x'), isNull);
      expect(fetched.any((p) => p.endsWith('/storage/v1/object/public/public-assets/logos/a.png')), isTrue);
      expect(fetched.any((p) => p.contains('b%20menu.png')), isTrue);
    });

    test('segunda abertura usa o que está no aparelho, mesmo sem rede', () async {
      await OrganizationBranding(local: local, fetcher: fetcher).load('u1', items);
      fetched.clear();
      final offline = OrganizationBranding(local: local, fetcher: (_) async => null);
      await offline.load('u1', () async => throw const SocketException('sem rede'));
      expect(offline.logoFor('org-a'), isNotNull);
      expect(fetched, isEmpty);
    });

    test('empresa que saiu da lista perde o logo; sair da conta apaga tudo', () async {
      final branding = OrganizationBranding(local: local, fetcher: fetcher);
      await branding.load('u1', items);
      final fileA = branding.logoFor('org-a')!;
      await branding.load('u1', () async => [(await items()).last]);
      expect(branding.logoFor('org-a'), isNull);
      expect(fileA.existsSync(), isFalse);
      await branding.clear();
      expect(branding.logoFor('org-b'), isNull);
      expect(Directory('${local.filesDir.path}/branding').existsSync(), isFalse);
      expect(await local.read('branding_u1'), isNull);
    });

    test('logos de outro usuário não aparecem', () async {
      final branding = OrganizationBranding(local: local, fetcher: fetcher);
      await branding.load('u1', items);
      await branding.clear();
      await branding.load('u2', () async => []);
      expect(branding.logoFor('org-a'), isNull);
    });

    test('iniciais para empresa sem logo', () {
      expect(OrganizationAvatar.initials('Eletrônica ArtVideo'), 'EA');
      expect(OrganizationAvatar.initials('Union'), 'U');
      expect(OrganizationAvatar.initials('  '), '?');
    });
  });
}
