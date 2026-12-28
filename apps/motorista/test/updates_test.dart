import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/storage/local_store.dart';
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/core/updates/update_manifest.dart';
import 'package:motorista_union/core/updates/update_ports.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/update_dialog.dart';

const _base = 'https://github.com/$releaseRepository/releases/download/$releaseTag';

Map<String, dynamic> _entry(int build, {String version = '1.2.0', String sha = '', int? size, List<String>? changes}) => {
  'version': version,
  'build': build,
  'url': '$_base/UnionMotorista-$version-b$build.apk',
  'sha256': sha,
  'size': ?size,
  'published_at': '2026-12-22T12:00:00Z',
  'changes': changes ?? ['Novidade $build'],
};

class _Source implements ManifestSource {
  UpdateManifest? manifest;
  int calls = 0;
  @override
  Future<UpdateManifest?> fetch() async {
    calls++;
    return manifest;
  }
}

class _Downloader implements ApkDownloader {
  _Downloader(this.bytes);
  List<int> bytes;
  int calls = 0;
  Object? failWith;
  Completer<void>? hold;

  @override
  Future<void> download({
    required Uri url,
    required File target,
    required void Function(int received, int total) onProgress,
    required CancelToken cancel,
    int? expectedSize,
  }) async {
    calls++;
    if (failWith != null) throw failWith!;
    onProgress(bytes.length ~/ 2, bytes.length);
    if (hold != null) {
      cancel.onCancel(() => hold!.complete());
      await hold!.future;
      if (cancel.cancelled) throw const DownloadCancelled();
    }
    await target.parent.create(recursive: true);
    await target.writeAsBytes(bytes);
    onProgress(bytes.length, bytes.length);
  }
}

class _Installer implements ApkInstaller {
  bool allowed = true;
  ApkInspection? inspection;
  final List<String> calls = [];

  @override
  Future<bool> canInstall() async => allowed;
  @override
  Future<void> openInstallSettings() async => calls.add('settings');
  @override
  Future<ApkInspection?> inspect(String path) async => inspection;
  @override
  Future<void> install(String path) async => calls.add('install');
}

void main() {
  late Directory dir;
  late FileLocalStore local;
  late _Source source;
  late _Downloader downloader;
  late _Installer installer;
  late DateTime now;
  String? notice;
  Object? saveError;
  late List<List<String>> saved;
  final apk = utf8.encode('apk-de-teste');
  final apkSha = sha256.convert(apk).toString();

  UpdateManifest manifest({int build = 12, bool mandatory = false, int minBuild = 0, String? sha}) => UpdateManifest.parse({
    ..._entry(build, sha: sha ?? apkSha, size: apk.length),
    'package': appPackage,
    'mandatory': mandatory,
    'min_supported_build': minBuild,
    'reason': mandatory || minBuild > 0 ? 'Correção crítica de segurança.' : '',
    'history': [_entry(8, version: '1.1.0', sha: 'a' * 64), _entry(build, sha: sha ?? apkSha)],
  })!;

  UpdateController controller({int installed = 8}) => UpdateController(
    source: source,
    downloader: downloader,
    installer: installer,
    local: local,
    directory: Directory('${dir.path}/updates'),
    installedBuild: installed,
    installedVersion: '1.1.0',
    notice: () => notice,
    beforeInstall: () async {
      if (saveError != null) throw saveError!;
      // Fotografia das chamadas ao instalador no momento em que os dados são gravados.
      saved.add([...installer.calls]);
    },
    clock: () => now,
  );

  ApkInspection ok(int build) => ApkInspection(package: appPackage, versionCode: build, signatureMatches: true);

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('updates_test_');
    local = FileLocalStore(Directory('${dir.path}/store'));
    source = _Source();
    downloader = _Downloader(apk);
    installer = _Installer()..inspection = ok(12);
    now = DateTime.utc(2026, 12, 22, 12);
    notice = null;
    saveError = null;
    saved = [];
  });

  tearDown(() async {
    try {
      await dir.delete(recursive: true);
    } on FileSystemException {
      // Windows pode manter a pasta aberta por um instante
    }
  });

  group('manifesto', () {
    test('aceita só link https do repositório de releases', () {
      expect(ReleaseEntry.parse({'build': 3, 'url': 'http://github.com/$releaseRepository/x.apk'}), isNull);
      expect(ReleaseEntry.parse({'build': 3, 'url': 'https://exemplo.com/app.apk'}), isNull);
      expect(ReleaseEntry.parse({'version': '1'}), isNull);
      expect(ReleaseEntry.parse({'version': '1.2.0', 'build': 12, 'url': '$_base/UnionMotorista.apk'})?.build, 12);
    });

    test('formato antigo (version, build, url, sha256, notes) continua válido', () {
      final m = UpdateManifest.parse({
        'version': '1.1.0',
        'build': 8,
        'url': '$_base/UnionMotorista.apk',
        'sha256': 'b' * 64,
        'notes': 'Primeira versão',
      })!;
      expect(m.latest.build, 8);
      expect(m.latest.changes, ['Primeira versão']);
      expect(m.mandatory, isFalse);
      expect(m.history.single.build, 8);
    });

    test('sem url usa o link padrão e sha256 inválido é ignorado', () {
      final entry = ReleaseEntry.parse({'version': '1', 'build': 2, 'sha256': 'xyz'})!;
      expect(entry.url, contains('/releases/download/union-motorista-app/'));
      expect(entry.sha256, isEmpty);
    });

    test('recusa manifesto de outro pacote', () {
      expect(UpdateManifest.parse({..._entry(12), 'package': 'com.outro.app'}), isNull);
    });

    test('histórico ordenado do mais novo para o mais antigo, sem repetir build', () {
      final m = manifest();
      expect(m.history.map((e) => e.build), [12, 8]);
      expect(m.history.last.url, endsWith('UnionMotorista-1.1.0-b8.apk'));
    });

    test('o latest.json gerado pelo pipeline (v2 e o antigo v1) é lido pelo aplicativo', () {
      final v2 = UpdateManifest.parse(jsonDecode(File('test/fixtures/latest_v2.json').readAsStringSync()))!;
      expect(v2.latest.build, 9);
      expect(v2.latest.size, 52428800);
      expect(v2.latest.changes, isNotEmpty);
      expect(v2.history.map((e) => e.build), [9, 8]);
      expect(v2.history.last.url, endsWith('UnionMotorista-1.1.0-b8.apk'));
      expect(v2.mandatory, isFalse);
      final v1 = UpdateManifest.parse(jsonDecode(File('test/fixtures/latest_v1.json').readAsStringSync()))!;
      expect(v1.latest.build, 8);
    });

    test('toJson e parse são inversos', () {
      final again = UpdateManifest.parse(manifest(mandatory: true, minBuild: 9).toJson())!;
      expect(again.mandatory, isTrue);
      expect(again.minSupportedBuild, 9);
      expect(again.history.length, 2);
    });
  });

  group('verificação', () {
    test('compara pelo versionCode, não pelo nome da versão', () async {
      source.manifest = UpdateManifest.parse({..._entry(8, version: '9.9.9'), 'package': appPackage});
      final c = controller();
      await c.check();
      expect(c.hasUpdate, isFalse, reason: 'mesmo build com nome maior não é atualização');
      source.manifest = UpdateManifest.parse({..._entry(9, version: '0.0.1'), 'package': appPackage});
      await c.check();
      expect(c.hasUpdate, isTrue, reason: 'build maior é atualização, mesmo com nome menor');
    });

    test('sem rede: manual mostra erro, automática falha em silêncio e guarda o manifesto anterior', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      await local.write('probe', {'x': 1});
      source.manifest = null;
      expect(await c.check(), UpdateCheckResult.failed);
      expect(c.stage, UpdateStage.idle);
      expect(c.hasUpdate, isTrue, reason: 'continua com o último manifesto conhecido');
      expect(await c.check(manual: true), UpdateCheckResult.failed);
      expect(c.stage, UpdateStage.failed);
      expect(c.error, contains('consultar'));
    });

    test('start() mostra o manifesto guardado antes de consultar a rede', () async {
      source.manifest = manifest();
      await controller().check();
      final other = controller();
      source.manifest = null;
      await other.start();
      expect(other.hasUpdate, isTrue);
      expect(other.history.length, 2);
    });

    test('retorno do segundo plano respeita o intervalo', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      expect(source.calls, 1);
      now = now.add(const Duration(minutes: 5));
      await c.onResume();
      expect(source.calls, 1);
      now = now.add(const Duration(minutes: 40));
      await c.onResume();
      expect(source.calls, 2);
    });

    test('obrigatória: por mandatory e por min_supported_build', () async {
      source.manifest = manifest(mandatory: true);
      final c = controller();
      await c.check();
      expect(c.mandatory, isTrue);
      expect(c.mandatoryReason, contains('segurança'));
      source.manifest = manifest(minBuild: 9);
      await c.check();
      expect(c.mandatory, isTrue);
      source.manifest = manifest(minBuild: 5);
      await c.check();
      expect(c.mandatory, isFalse);
    });

    test('opcional adiada não volta na mesma abertura; manual reabre', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      expect(c.shouldPrompt, isTrue);
      c.dismiss();
      expect(c.shouldPrompt, isFalse);
      await c.check(manual: true);
      expect(c.shouldPrompt, isTrue);
    });

    test('obrigatória não é adiada', () async {
      source.manifest = manifest(mandatory: true);
      final c = controller();
      await c.check();
      c.dismiss();
      expect(c.shouldPrompt, isTrue);
    });
  });

  group('baixar e instalar', () {
    test('caminho feliz: baixa, confere SHA-256, pacote, versão e assinatura e abre o instalador', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      await c.startUpdate();
      expect(downloader.calls, 1);
      expect(installer.calls, ['install']);
      expect(c.stage, UpdateStage.readyToInstall);
      expect(c.percent, 100);
    });

    test('SHA-256 diferente descarta o arquivo e nunca instala', () async {
      source.manifest = manifest(sha: 'c' * 64);
      final c = controller();
      await c.check();
      await c.startUpdate();
      expect(c.stage, UpdateStage.failed);
      expect(c.error, contains('SHA-256'));
      expect(installer.calls, isEmpty);
      expect(Directory('${dir.path}/updates').listSync(), isEmpty);
    });

    test('pacote, versão ou assinatura diferentes descartam o arquivo', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      for (final bad in [
        const ApkInspection(package: 'com.outro', versionCode: 12, signatureMatches: true),
        const ApkInspection(package: appPackage, versionCode: 11, signatureMatches: true),
        const ApkInspection(package: appPackage, versionCode: 12, signatureMatches: false),
      ]) {
        installer.inspection = bad;
        await c.startUpdate();
        expect(c.stage, UpdateStage.failed);
        expect(installer.calls, isEmpty);
        expect(Directory('${dir.path}/updates').listSync(), isEmpty);
      }
    });

    test('sem checksum publicado a atualização é bloqueada', () async {
      source.manifest = manifest(sha: '');
      final c = controller();
      await c.check();
      await c.startUpdate();
      expect(c.stage, UpdateStage.failed);
      expect(downloader.calls, 0);
    });

    test('jornada ativa não impede baixar e instalar, opcional ou obrigatória', () async {
      for (final mandatory in [false, true]) {
        installer.calls.clear();
        saved.clear();
        source.manifest = manifest(mandatory: mandatory);
        notice = 'O rastreamento pode ser interrompido brevemente durante a instalação.';
        final c = controller();
        await c.check();
        await c.startUpdate();
        expect(c.stage, UpdateStage.readyToInstall);
        expect(installer.calls, ['install']);
        expect(saved, [isEmpty], reason: 'grava os dados antes de abrir o instalador');
      }
    });

    test('sem conseguir gravar no aparelho, o instalador não é aberto', () async {
      source.manifest = manifest();
      saveError = const FileSystemException('sem espaço');
      final c = controller();
      await c.check();
      await c.startUpdate();
      expect(c.stage, UpdateStage.failed);
      expect(c.error, contains('guardar os registros'));
      expect(installer.calls, isEmpty);
      saveError = null;
      await c.startUpdate();
      expect(installer.calls, ['install']);
    });

    test('autorização de fonte: abre a tela do sistema e continua ao voltar', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      installer.allowed = false;
      await c.startUpdate();
      expect(c.stage, UpdateStage.awaitingPermission);
      expect(installer.calls, ['settings']);
      installer.allowed = true;
      await c.onResume();
      expect(installer.calls, ['settings', 'install']);
      expect(downloader.calls, 1, reason: 'o arquivo já baixado é reaproveitado');
    });

    test('cancelar o download volta ao início e não deixa arquivo', () async {
      source.manifest = manifest();
      downloader.hold = Completer<void>();
      final c = controller();
      await c.check();
      final running = c.startUpdate();
      await Future<void>.delayed(Duration.zero);
      expect(c.stage, UpdateStage.downloading);
      expect(c.percent, 50);
      c.cancelDownload();
      await running;
      expect(c.stage, UpdateStage.idle);
      expect(installer.calls, isEmpty);
      expect(Directory('${dir.path}/updates').existsSync() ? Directory('${dir.path}/updates').listSync() : [], isEmpty);
    });

    test('falha de conexão e falta de espaço mostram mensagem clara e permitem tentar de novo', () async {
      source.manifest = manifest();
      final c = controller();
      await c.check();
      downloader.failWith = const DownloadFailure('Conexão perdida durante o download.');
      await c.startUpdate();
      expect(c.stage, UpdateStage.failed);
      expect(c.error, contains('Conexão'));
      downloader.failWith = const DownloadFailure('Armazenamento insuficiente.', storage: true);
      await c.startUpdate();
      expect(c.error, contains('Armazenamento'));
      downloader.failWith = null;
      await c.startUpdate();
      expect(c.stage, UpdateStage.readyToInstall);
    });

    test('limpeza remove arquivos de versões já instaladas e arquivos desconhecidos', () async {
      final updates = Directory('${dir.path}/updates')..createSync(recursive: true);
      File('${updates.path}/UnionWorld-8.apk').writeAsStringSync('velho');
      File('${updates.path}/UnionWorld-12.apk').writeAsStringSync('novo');
      File('${updates.path}/lixo.tmp').writeAsStringSync('x');
      await controller().cleanup();
      final left = updates.listSync().map((e) => e.uri.pathSegments.last).toList();
      expect(left, ['UnionWorld-12.apk']);
    });
  });

  group('modal de atualização', () {
    Future<UpdateController> open(WidgetTester tester, UpdateManifest m) async {
      source.manifest = m;
      final c = controller();
      await tester.runAsync(c.check);
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(onPressed: () => showUpdateDialog(context, c), child: const Text('abrir')),
            ),
          ),
        ),
      );
      await tester.tap(find.text('abrir'));
      await tester.pumpAndSettle();
      return c;
    }

    testWidgets('mostra versões, data, tamanho, novidades e os botões da atualização opcional', (tester) async {
      await open(tester, manifest());
      expect(find.text('Nova versão disponível'), findsOneWidget);
      expect(find.text('1.1.0 (8)'), findsOneWidget);
      expect(find.text('1.2.0 (12)'), findsOneWidget);
      expect(find.text('22/12/2026'), findsOneWidget);
      expect(find.text('Novidade 12'), findsOneWidget);
      expect(find.text('Instalar'), findsOneWidget);
      expect(find.text('Mais tarde'), findsOneWidget);
    });

    testWidgets('"Mais tarde" fecha o modal e não repete na mesma abertura', (tester) async {
      final c = await open(tester, manifest());
      await tester.tap(find.text('Mais tarde'));
      await tester.pumpAndSettle();
      expect(find.text('Nova versão disponível'), findsNothing);
      expect(c.shouldPrompt, isFalse);
    });

    testWidgets('obrigatória não tem "Mais tarde"', (tester) async {
      await open(tester, manifest(mandatory: true));
      expect(find.text('Atualização obrigatória'), findsOneWidget);
      expect(find.text('Correção crítica de segurança.'), findsOneWidget);
      expect(find.text('Mais tarde'), findsNothing);
      expect(find.text('Instalar'), findsOneWidget);
    });

    testWidgets('"Mais tarde" e "Instalar" ficam na mesma linha e com a mesma altura', (tester) async {
      await open(tester, manifest());
      final later = tester.getRect(find.widgetWithText(OutlinedButton, 'Mais tarde'));
      final install = tester.getRect(find.widgetWithText(FilledButton, 'Instalar'));
      expect(later.top, install.top);
      expect(later.height, install.height);
      expect(later.right, lessThan(install.left));
    });

    testWidgets('obrigatória sem internet durante a jornada pode ser adiada e volta com a conexão', (tester) async {
      notice = 'O rastreamento pode ser interrompido brevemente durante a instalação.';
      final c = await open(tester, manifest(mandatory: true));
      expect(find.text('Mais tarde'), findsNothing);
      await tester.runAsync(() => c.setOnline(false));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Mais tarde'));
      await tester.pumpAndSettle();
      expect(c.shouldPrompt, isFalse);
      await tester.runAsync(() => c.setOnline(true));
      expect(c.shouldPrompt, isTrue);
      expect(c.deferrable, isFalse);
    });

    testWidgets('com jornada ativa o botão continua habilitado e só avisa sobre o GPS', (tester) async {
      notice = 'O rastreamento pode ser interrompido brevemente durante a instalação.';
      await open(tester, manifest(mandatory: true));
      expect(find.textContaining('interrompido brevemente'), findsOneWidget);
      expect(find.textContaining('Conclua'), findsNothing);
      expect(find.text('Voltar à jornada'), findsNothing);
      final install = tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Instalar'));
      expect(install.onPressed, isNotNull);
    });

    testWidgets('durante o download mostra porcentagem e permite cancelar', (tester) async {
      downloader.hold = Completer<void>();
      final c = await open(tester, manifest());
      await tester.tap(find.text('Instalar'));
      await tester.pump();
      await tester.pump();
      expect(find.textContaining('50%'), findsOneWidget);
      expect(find.text('Cancelar download'), findsOneWidget);
      await tester.tap(find.text('Cancelar download'));
      await tester.pumpAndSettle();
      expect(c.stage, UpdateStage.idle);
      expect(find.text('Instalar'), findsOneWidget);
    });

    testWidgets('erro de checksum aparece no modal com opção de tentar de novo', (tester) async {
      await open(tester, manifest(sha: 'c' * 64));
      await tester.runAsync(() async {
        await tester.tap(find.text('Instalar'));
        await Future<void>.delayed(const Duration(milliseconds: 100));
      });
      await tester.pumpAndSettle();
      expect(find.textContaining('SHA-256'), findsOneWidget);
      expect(find.text('Tentar novamente'), findsOneWidget);
    });
  });
}
