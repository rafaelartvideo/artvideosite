import 'package:material_ui/material_ui.dart';

import 'package:motorista_union/core/auth/access.dart';
import 'package:motorista_union/core/storage/local_store.dart';

/// Estado de implementação de um módulo. Só `implemented` aparece para o usuário.
enum ModuleState { implemented, planned }

/// Resposta da verificação de um módulo para o usuário e a empresa ativos.
class ModuleVerdict {
  const ModuleVerdict.allowed() : allowed = true, reason = '';
  const ModuleVerdict.denied(this.reason) : allowed = false;
  final bool allowed;
  final String reason;
}

/// Tudo o que um módulo recebe da infraestrutura quando é aberto para a sessão e a empresa atuais.
/// O módulo nunca cria cliente Supabase, sessão nem login próprios.
class ModuleContext {
  const ModuleContext({
    required this.userId,
    required this.access,
    required this.local,
    required this.connectivity,
    required this.sessionExpired,
  });
  final String userId;
  final AccessSnapshot access;
  final LocalStore local;
  final Stream<bool>? connectivity;

  /// O módulo avisa que o servidor recusou a sessão: a sessão central encerra e limpa tudo.
  final Future<void> Function(String notice) sessionExpired;

  String get organizationId => access.organizationId;
}

/// Instância viva de um módulo (controlador, serviços e assinaturas). Existe só enquanto a
/// sessão e a empresa forem as mesmas; ao trocar de empresa ou sair, é encerrada e descartada.
abstract class ModuleRuntime {
  Future<void> start();

  /// Aplicativo voltou ao primeiro plano (`true`) ou foi para segundo plano.
  void setForeground(bool value);

  /// Motivo pelo qual a empresa não pode ser trocada agora (ex.: jornada em andamento), ou `null`.
  String? switchBlocker() => null;

  /// Aviso mostrado antes de atualizar (ex.: o GPS para por instantes), ou `null`. Nunca impede.
  String? updateNotice() => null;

  /// Termina de gravar no aparelho o que está em memória, antes de o instalador ser aberto.
  Future<void> prepareForUpdate() async {}

  /// Descreve o que o usuário perde ao sair da conta (jornada ativa, registros sem envio), ou `null`.
  String? logoutWarning() => null;

  Widget buildHome(BuildContext context);

  /// Encerra serviços e assinaturas e apaga do aparelho os dados em cache desta conta/empresa.
  Future<void> shutdown();
}

/// Definição de um módulo do aplicativo (registro central).
class AppModule {
  const AppModule({
    required this.id,
    required this.name,
    required this.icon,
    required this.description,
    required this.initialRoute,
    required this.state,
    this.requiredOrgModules = const {},
    this.requiredPermissions = const {},
    this.background = false,
    this.verify,
    this.create,
  });

  final String id;
  final String name;
  final IconData icon;
  final String description;

  /// Rota inicial do módulo na navegação do aplicativo.
  final String initialRoute;
  final ModuleState state;

  /// Módulos do CRM que a empresa precisa ter habilitados (disponibilidade por empresa).
  final Set<String> requiredOrgModules;

  /// Permissões individuais do usuário no CRM (todas são exigidas).
  final Set<String> requiredPermissions;

  /// Mantém o módulo ativo enquanto houver sessão, mesmo fora da tela dele (ex.: rastreamento
  /// de uma jornada em andamento depois de reiniciar o aparelho).
  final bool background;

  /// Verificação adicional no servidor (ex.: motorista vinculado à empresa).
  final Future<ModuleVerdict> Function(AccessSnapshot access)? verify;
  final ModuleRuntime Function(ModuleContext context)? create;

  bool get implemented => state == ModuleState.implemented && create != null;

  /// Regras que dependem só do acesso já carregado: empresa, funcionário ativo e permissões.
  ModuleVerdict check(AccessSnapshot access) {
    if (!access.employeeActive) return const ModuleVerdict.denied('Cadastro de funcionário inativo.');
    for (final m in requiredOrgModules) {
      if (!access.hasModule(m)) return ModuleVerdict.denied('O módulo $name não está habilitado para esta empresa.');
    }
    for (final p in requiredPermissions) {
      if (!access.hasPermission(p)) return ModuleVerdict.denied('Seu usuário não tem permissão para o módulo $name.');
    }
    return const ModuleVerdict.allowed();
  }
}
