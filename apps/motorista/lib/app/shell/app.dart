import 'package:flutter_localizations/flutter_localizations.dart'
    show GlobalWidgetsLocalizations;
import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/modules/motorista/application/motorista_controller.dart';
import 'package:motorista_union/app/shell/gate_screens.dart';
import 'package:motorista_union/modules/motorista/presentation/home.dart';
import 'package:motorista_union/shared/theme/theme.dart';
import 'package:motorista_union/shared/widgets/widgets.dart';

class UnionMotoristaApp extends StatelessWidget {
  const UnionMotoristaApp({super.key, required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: controller,
    builder: (context, _) => MaterialApp(
      title: 'Union Motorista',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light),
      darkTheme: buildTheme(Brightness.dark),
      themeMode: controller.themeMode,
      locale: const Locale('pt', 'BR'),
      supportedLocales: const [Locale('pt', 'BR')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ],
      home: MessageListener(controller: controller, child: _Gate(controller: controller)),
    ),
  );
}

class _Gate extends StatelessWidget {
  const _Gate({required this.controller});
  final MotoristaController controller;

  @override
  Widget build(BuildContext context) => switch (controller.phase) {
    AppPhase.booting => const Splash(),
    AppPhase.loading => const Splash(label: 'Carregando seus dados…'),
    AppPhase.signedOut => LoginScreen(controller: controller),
    AppPhase.blocked => BlockedScreen(controller: controller),
    AppPhase.terms => TermsScreen(controller: controller),
    AppPhase.ready => HomeShell(controller: controller),
  };
}
