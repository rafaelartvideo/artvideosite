import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/app/routing/app_router.dart';
import 'package:motorista_union/app/shell/gate_screens.dart';
import 'package:motorista_union/app/shell/module_page.dart';
import 'package:motorista_union/app/shell/modules_home.dart';
import 'package:motorista_union/app/shell/startup_splash.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/push/push.dart';
import 'package:motorista_union/core/push/push_module.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/core/updates/update_controller.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/update_dialog.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

class UnionWorldApp extends StatefulWidget {
  const UnionWorldApp({super.key, required this.services, required this.registry});
  final AppServices services;
  final ModuleRegistry registry;

  @override
  State<UnionWorldApp> createState() => _UnionWorldAppState();
}

class _UnionWorldAppState extends State<UnionWorldApp> {
  final _navigator = GlobalKey<NavigatorState>();

  /// A abertura só toca uma vez, na inicialização do processo.
  bool _splashDone = false;
  bool _promptOpen = false;
  Timer? _promptTimer;
  StreamSubscription<PushMessage>? _pushSub;
  bool _openingLink = false;
  SessionPhase? _phase;

  @override
  void initState() {
    super.initState();
    widget.services.session.addListener(_onSession);
    widget.services.updates.addListener(_maybePrompt);
    final push = widget.services.push;
    push?.addListener(_openLink);
    _pushSub = push?.received.listen(_onPush);
    // Aviso que chegou antes de o aplicativo estar pronto para mostrá-lo.
    _promptTimer = Timer.periodic(const Duration(minutes: 1), (_) => _maybePrompt());
  }

  @override
  void dispose() {
    _promptTimer?.cancel();
    widget.services.session.removeListener(_onSession);
    widget.services.updates.removeListener(_maybePrompt);
    widget.services.push?.removeListener(_openLink);
    _pushSub?.cancel();
    super.dispose();
  }

  /// Mostra o modal de atualização quando há uma versão nova. A atualização opcional aparece
  /// uma vez por abertura; a obrigatória sempre aparece. A jornada não muda nada disso.
  void _maybePrompt() {
    if (!mounted || _promptOpen || !_splashDone) return;
    final updates = widget.services.updates;
    // Durante a carga a fase ainda vai mudar e fecharia o modal: espera assentar.
    final phase = widget.services.session.phase;
    if (phase == SessionPhase.booting || phase == SessionPhase.loading || !updates.shouldPrompt) return;
    if (updates.stage != UpdateStage.idle && updates.stage != UpdateStage.failed) return;
    final context = _navigator.currentContext;
    if (context == null) return;
    _promptOpen = true;
    showUpdateDialog(context, updates).whenComplete(() {
      _promptOpen = false;
      if (updates.mandatory && updates.shouldPrompt) _maybePrompt();
    });
  }

  /// Saiu da conta, perdeu o acesso ou trocou de empresa: nenhuma tela de módulo (e portanto
  /// nenhum dado) fica aberta por cima da tela principal.
  void _onSession() {
    final phase = widget.services.session.phase;
    final changed = phase != _phase;
    _phase = phase;
    if (changed) WidgetsBinding.instance.addPostFrameCallback((_) => _maybePrompt());
    if (phase != SessionPhase.ready) {
      // Só na mudança de fase: um aviso repetido não fecha diálogos abertos depois dela.
      if (changed) _navigator.currentState?.popUntil((route) => route.isFirst);
      return;
    }
    unawaited(_readyForPush());
    unawaited(_openLink());
  }

  /// Sessão pronta: o aparelho fica registrado; módulo sem tela própria de permissões tem o
  /// pedido de notificação feito pelo núcleo.
  Future<void> _readyForPush() async {
    final services = widget.services;
    final push = services.push;
    if (push == null) return;
    await push.register();
    if (services.session.phase != SessionPhase.ready) return;
    final asks = services.session.modules.any((m) {
      final runtime = m.background ? services.manager.runtimeFor(m.id) : null;
      return runtime is PushAwareRuntime && (runtime as PushAwareRuntime).asksNotificationPermission;
    });
    if (!asks) await push.requestPermission();
  }

  void _onPush(PushMessage message) {
    final session = widget.services.session;
    if (session.phase != SessionPhase.ready || message.organizationId != session.access?.organizationId) return;
    final runtime = widget.services.manager.runtimeFor(message.module);
    if (runtime is PushAwareRuntime) (runtime as PushAwareRuntime).onPush(message.data);
  }

  /// Deep link de uma notificação: troca de empresa se preciso, abre o módulo e entrega o
  /// destino a ele. Só empresas e módulos liberados para a conta são abertos.
  Future<void> _openLink() async {
    final services = widget.services;
    final push = services.push;
    final link = push?.pendingLink;
    if (link == null || _openingLink || services.session.phase != SessionPhase.ready) return;
    _openingLink = true;
    push!.consumeLink();
    try {
      final session = services.session;
      if (link.organizationId != session.access?.organizationId) {
        if (!session.organizations.any((o) => o.id == link.organizationId)) return;
        if (await session.switchOrganization(link.organizationId) != null) return;
        if (session.phase != SessionPhase.ready) return;
      }
      final module = session.modules.where((m) => m.id == link.module).firstOrNull;
      if (module == null) return;
      final runtime = services.manager.runtimeFor(module.id);
      if (session.modules.length > 1) {
        final navigator = _navigator.currentState;
        var current = '';
        navigator?.popUntil((route) {
          current = route.settings.name ?? '';
          return true;
        });
        if (current != module.initialRoute) {
          navigator?.popUntil((route) => route.isFirst);
          unawaited(navigator?.pushNamed(module.initialRoute));
        }
      }
      if (runtime is PushAwareRuntime) (runtime as PushAwareRuntime).openLink(link.data);
    } finally {
      _openingLink = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = widget.services;
    return AppScope(
      services: services,
      child: ListenableBuilder(
        listenable: Listenable.merge([services.session, services.prefs]),
        builder: (context, _) => MaterialApp(
          navigatorKey: _navigator,
          title: appName,
          debugShowCheckedModeBanner: false,
          theme: buildTheme(Brightness.light),
          darkTheme: buildTheme(Brightness.dark),
          themeMode: services.prefs.themeMode,
          locale: const Locale('pt', 'BR'),
          supportedLocales: const [Locale('pt', 'BR')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          builder: (context, child) => Stack(
            fit: StackFit.expand,
            children: [
              ?child,
              if (!_splashDone)
                StartupSplash(
                  ready: services.session.phase != SessionPhase.booting,
                  onFinished: () {
                    setState(() => _splashDone = true);
                    WidgetsBinding.instance.addPostFrameCallback((_) => _maybePrompt());
                  },
                ),
            ],
          ),
          onGenerateRoute: (settings) => generateAppRoute(settings, widget.registry),
          home: MessageListener(source: services.session, child: _Gate(session: services.session)),
        ),
      ),
    );
  }
}

class _Gate extends StatelessWidget {
  const _Gate({required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) => switch (session.phase) {
    SessionPhase.booting => const Splash(),
    SessionPhase.loading => const Splash(label: 'Carregando seus dados…'),
    SessionPhase.signedOut => LoginScreen(controller: session),
    SessionPhase.blocked => BlockedScreen(controller: session),
    SessionPhase.terms => TermsScreen(controller: session),
    // Um único módulo: abre direto nele. Vários: tela de módulos.
    SessionPhase.ready => session.modules.length == 1 ? ModulePage(moduleId: session.modules.first.id) : const ModulesHome(),
  };
}
