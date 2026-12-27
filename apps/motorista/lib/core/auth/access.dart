import 'package:motorista_union/shared/utils/json.dart';

/// Janela de horário de acesso do funcionário (mesma regra do CRM).
class AccessWindow {
  const AccessWindow({required this.allowed, this.restricted = false, this.nextEndAt, this.serverNow});

  const AccessWindow.open() : this(allowed: true);

  factory AccessWindow.fromJson(Object? value) {
    final data = asJson(value);
    return AccessWindow(
      allowed: data['allowed'] == true,
      restricted: data['restricted'] == true,
      nextEndAt: parseDate(data['next_end_at']),
      serverNow: parseDate(data['server_now']),
    );
  }

  final bool allowed;
  final bool restricted;
  final DateTime? nextEndAt;
  final DateTime? serverNow;

  /// Tempo até o fim do intervalo atual, medido pelo relógio do servidor (o relógio do aparelho
  /// pode estar errado). `null` quando o acesso não tem hora para acabar.
  Duration? untilEnd() {
    if (!allowed || !restricted || nextEndAt == null || serverNow == null) return null;
    final left = nextEndAt!.difference(serverNow!);
    return left.isNegative ? Duration.zero : left;
  }
}

class OrganizationRef {
  const OrganizationRef({required this.id, required this.name, this.modules = const {}});
  final String id;
  final String name;

  /// Módulos habilitados para esta empresa (quando o servidor informa).
  final Set<String> modules;
}

/// Resultado de `load_auth_access_v1`: tudo o que define o acesso do usuário na empresa ativa.
/// O servidor é a autoridade; o aplicativo só lê e esconde o que não está liberado.
class AccessSnapshot {
  const AccessSnapshot({
    required this.raw,
    required this.organizationId,
    required this.organizationName,
    required this.employeeName,
    required this.employeeActive,
    required this.permissions,
    required this.modules,
    required this.organizations,
    required this.pendingTerms,
    required this.window,
  });

  factory AccessSnapshot.fromJson(Json data) {
    final active = asJson(data['activeOrganization']);
    final employee = asJson(data['employee']);
    return AccessSnapshot(
      raw: data,
      organizationId: str(active['organization_id']),
      organizationName: str(active['organization_name'], appDisplayFallback),
      employeeName: str(employee['full_name'], 'Colaborador'),
      employeeActive: employee['is_active'] == true,
      permissions: _strings(data['permissions']),
      modules: _strings(data['modules']),
      organizations: [
        for (final o in rows(data['organizations']))
          if (str(o['organization_id']).isNotEmpty)
            OrganizationRef(
              id: str(o['organization_id']),
              name: str(o['organization_name'], 'Empresa'),
              modules: _strings(o['enabled_modules']),
            ),
      ],
      pendingTerms: rows(data['pendingTerms']),
      window: data.containsKey('accessWindow') ? AccessWindow.fromJson(data['accessWindow']) : const AccessWindow.open(),
    );
  }

  static const appDisplayFallback = 'Union World';

  /// Resposta original do servidor (guardada em cache para o uso sem internet).
  final Json raw;
  final String organizationId;
  final String organizationName;
  final String employeeName;
  final bool employeeActive;
  final Set<String> permissions;

  /// Módulos do CRM habilitados na empresa ativa.
  final Set<String> modules;
  final List<OrganizationRef> organizations;
  final List<Json> pendingTerms;
  final AccessWindow window;

  bool get hasOrganization => organizationId.isNotEmpty;
  bool hasModule(String key) => modules.contains(key);
  bool hasPermission(String key) => permissions.contains(key);

  static Set<String> _strings(Object? value) =>
      value is List ? {for (final v in value) if (v is String && v.isNotEmpty) v} : <String>{};
}
