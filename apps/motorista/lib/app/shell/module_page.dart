import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/app_scope.dart';
import 'package:motorista_union/core/auth/session_controller.dart';

/// Tela inicial de um módulo. Se o usuário perder o acesso a ele durante o uso (permissão
/// retirada, horário encerrado), a tela se fecha sozinha.
class ModulePage extends StatelessWidget {
  const ModulePage({super.key, required this.moduleId});
  final String moduleId;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return ListenableBuilder(
      listenable: app.session,
      builder: (context, _) {
        final allowed = app.session.phase == SessionPhase.ready && app.session.modules.any((m) => m.id == moduleId);
        final runtime = allowed ? app.manager.runtimeFor(moduleId) : null;
        if (runtime == null) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            final navigator = Navigator.maybeOf(context);
            if (navigator != null && navigator.canPop()) navigator.pop();
          });
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        return runtime.buildHome(context);
      },
    );
  }
}
