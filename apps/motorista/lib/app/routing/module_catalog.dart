import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/modules/module_registry.dart';
import 'package:motorista_union/modules/motorista/motorista_module.dart';

/// Catálogo de todos os módulos do Union World.
///
/// Só o Motorista está implementado. Os demais ficam registrados como `planned`: nunca aparecem
/// para o usuário, não têm tela e não inicializam nada. Para implementar um deles, troque a
/// linha por um `AppModule` implementado (ver a nota "Aplicativo Union World" do Obsidian).
ModuleRegistry buildModuleRegistry({required MotoristaDependencies motorista}) => ModuleRegistry([
  motoristaModule(motorista),
  plannedModule(id: 'tecnico', name: 'Técnico', icon: Icons.build_outlined),
  plannedModule(id: 'atendimentos', name: 'Atendimentos', icon: Icons.support_agent_outlined),
  plannedModule(id: 'ordens_servico', name: 'Ordens de serviço', icon: Icons.assignment_outlined),
  plannedModule(id: 'estoque', name: 'Estoque', icon: Icons.inventory_2_outlined),
  plannedModule(id: 'vendas', name: 'Vendas', icon: Icons.point_of_sale_outlined),
  plannedModule(id: 'financeiro', name: 'Financeiro', icon: Icons.account_balance_wallet_outlined),
  plannedModule(id: 'gestao', name: 'Gestão', icon: Icons.insights_outlined),
  plannedModule(id: 'agenda', name: 'Agenda', icon: Icons.calendar_month_outlined),
]);
