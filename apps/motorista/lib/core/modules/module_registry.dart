import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/auth/access.dart';
import 'package:motorista_union/core/modules/app_module.dart';

/// Registro central dos módulos. Para acrescentar um módulo: crie `modules/<nome>/`, devolva um
/// [AppModule] com `state: implemented` e `create`, e registre-o em `app/routing/module_catalog.dart`.
/// Autenticação, empresa, permissões e navegação não mudam.
class ModuleRegistry {
  ModuleRegistry(Iterable<AppModule> modules) : modules = List.unmodifiable(modules) {
    final ids = <String>{};
    for (final m in this.modules) {
      if (!ids.add(m.id)) throw ArgumentError('Módulo repetido: ${m.id}');
    }
  }

  final List<AppModule> modules;

  AppModule? byId(String id) => modules.where((m) => m.id == id).firstOrNull;
  AppModule? byRoute(String route) => modules.where((m) => m.initialRoute == route).firstOrNull;

  /// Módulos implementados (os planejados nunca aparecem).
  Iterable<AppModule> get implemented => modules.where((m) => m.implemented);

  /// Módulos implementados que o acesso carregado permite (sem a verificação no servidor).
  List<AppModule> candidates(AccessSnapshot access) => [
    for (final m in implemented)
      if (m.check(access).allowed) m,
  ];
}

/// Definição de um módulo ainda não desenvolvido: fica no registro, mas é invisível.
AppModule plannedModule({required String id, required String name, required IconData icon}) => AppModule(
  id: id,
  name: name,
  icon: icon,
  description: '',
  initialRoute: '/$id',
  state: ModuleState.planned,
);
