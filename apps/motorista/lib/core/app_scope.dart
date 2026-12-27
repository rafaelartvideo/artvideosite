import 'package:flutter/widgets.dart';

import 'package:motorista_union/core/auth/session_controller.dart';
import 'package:motorista_union/core/modules/module_manager.dart';
import 'package:motorista_union/core/organization/organization_branding.dart';
import 'package:motorista_union/core/push/push_controller.dart';
import 'package:motorista_union/core/storage/app_preferences.dart';
import 'package:motorista_union/core/updates/update_controller.dart';

/// Serviços compartilhados entregues às telas de qualquer módulo (sessão, preferências,
/// atualização). Os módulos recebem isto e nunca criam os seus próprios.
class AppServices {
  const AppServices({
    required this.session,
    required this.manager,
    required this.prefs,
    required this.updates,
    required this.branding,
    this.push,
  });
  final SessionController session;
  final ModuleManager manager;
  final AppPreferences prefs;
  final UpdateController updates;

  /// Logos das empresas do usuário (a marca do aplicativo é sempre a do Union World).
  final OrganizationBranding branding;

  /// Notificações push (ausente nos testes que não tratam delas).
  final PushController? push;
}

class AppScope extends InheritedWidget {
  const AppScope({super.key, required this.services, required super.child});
  final AppServices services;

  static AppServices of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<AppScope>();
    assert(scope != null, 'AppScope ausente');
    return scope!.services;
  }

  @override
  bool updateShouldNotify(AppScope oldWidget) => services != oldWidget.services;
}
