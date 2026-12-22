import 'package:flutter_localizations/flutter_localizations.dart' show GlobalWidgetsLocalizations;
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/app/routing/app_router.dart';
import 'package:motorista_union/app/shell/gate_screens.dart';
import 'package:motorista_union/app/shell/module_page.dart';
import 'package:motorista_union/app/shell/modules_home.dart';
import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/config/app_config.dart';
import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/shared/theme/theme.dart';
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

  @override
  void initState() {
    super.initState();
    widget.services.session.addListener(_onSession);
  }

  @override
  void dispose() {
    widget.services.session.removeListener(_onSession);
    super.dispose();
  }

  /// Saiu da conta, perdeu o acesso ou trocou de empresa: nenhuma tela de módulo (e portanto
  /// nenhum dado) fica aberta por cima da tela principal.
  void _onSession() {
    if (widget.services.session.phase != SessionPhase.ready) {
      _navigator.currentState?.popUntil((route) => route.isFirst);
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
          localizationsDelegates: const [GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate],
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
