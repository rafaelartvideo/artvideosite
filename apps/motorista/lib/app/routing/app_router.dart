import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/app/shell/module_page.dart';
import 'package:motorista_union/core/modules/module_registry.dart';

/// Rotas do aplicativo: cada módulo implementado responde pela sua rota inicial. Rota de módulo
/// planejado, ou desconhecida, não existe (volta à tela principal).
Route<void>? generateAppRoute(RouteSettings settings, ModuleRegistry registry) {
  final name = settings.name;
  if (name == null) return null;
  final module = registry.byRoute(name);
  if (module == null || !module.implemented) return null;
  return MaterialPageRoute<void>(settings: settings, builder: (_) => ModulePage(moduleId: module.id));
}
