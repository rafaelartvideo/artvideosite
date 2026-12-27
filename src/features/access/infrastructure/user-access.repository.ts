import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  PERMISSIONS_CHANGED_EVENT,
  LEGACY_PERMISSIONS_CHANGED_EVENT,
  dispatchCompatibleEvent,
} from "@/lib/platform-identifiers";
import {
  authEmailForUsername,
  isValidUsername,
  normalizeUsername,
  usernameFromAuthEmail,
} from "@/features/auth/domain/username";

export type EmployeeAccess = {
  enabled: boolean;
  profile_id: string | null;
  user_id: string | null;
  username: string | null;
  email: string | null;
  role_id: string | null;
  is_owner: boolean;
  restrict_by_ip: boolean;
  allowed_ips: string[];
};

export type SaveEmployeeAccessInput = {
  organizationId: string;
  employeeId: string;
  enabled: boolean;
  username?: string | null;
  email?: string | null;
  password?: string | null;
  roleId?: string | null;
  restrictByIp?: boolean;
  allowedIps?: string[];
};

async function normalizeFunctionInvokeError(error: unknown) {
  if (error instanceof FunctionsHttpError) {
    try {
      const payload = await error.context.json();
      const message = typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.message === "string"
          ? payload.message
          : "";
      if (message.trim()) {
        const normalized = message.toLocaleLowerCase("pt-BR");
        if (normalized.includes("e-mail já cadastrado") || normalized.includes("already registered") || normalized.includes("already exists")) {
          return new Error("Este usuário já está em uso.");
        }
        return new Error(message.trim());
      }
    } catch {
      // Keep SDK fallback.
    }
  }
  if (error instanceof Error) return error;
  return new Error(String(error || "Não foi possível acessar o usuário do sistema."));
}

async function invokeEmployeeAccess(body: Record<string, unknown>) {
  const result = await supabase.functions.invoke("employee-access", { body });
  if (!result.error) return result;
  return { ...result, error: await normalizeFunctionInvokeError(result.error) };
}

export async function getEmployeeAccess(organizationId: string, employeeId: string) {
  const result = await invokeEmployeeAccess({
    action: "get_employee_access",
    organization_id: organizationId,
    employee_id: employeeId,
  });
  if (result.error || !result.data?.access) return result;

  const access = result.data.access as Record<string, unknown>;
  const username = normalizeUsername(access.username || usernameFromAuthEmail(access.email));
  return {
    ...result,
    data: {
      ...result.data,
      access: { ...access, username: username || null } as EmployeeAccess,
    },
  };
}

export async function checkEmployeeUsernameAvailability(organizationId: string, username: string) {
  const normalized = normalizeUsername(username);
  if (!isValidUsername(normalized)) return { available: false, error: null };

  const result = await invokeEmployeeAccess({
    action: "check_username_availability",
    organization_id: organizationId,
    username: normalized,
  });
  if (result.error) return { available: false, error: result.error };

  return {
    available: result.data?.available === true,
    error: null,
  };
}

export async function saveEmployeeAccess(input: SaveEmployeeAccessInput) {
  const emailInput = String(input.email || "").trim().replace(/\s+/g, "").toLowerCase();
  const username = normalizeUsername(input.username || usernameFromAuthEmail(emailInput));

  if (input.enabled && !isValidUsername(username)) {
    return { data: null, error: new Error("Informe um usuário válido com 3 a 32 caracteres.") };
  }

  let currentUsername = "";
  if (input.enabled && username) {
    const current = await getEmployeeAccess(input.organizationId, input.employeeId);
    if (!current.error && current.data?.access) {
      currentUsername = normalizeUsername(current.data.access.username || usernameFromAuthEmail(current.data.access.email));
    }

    if (currentUsername !== username) {
      const availability = await checkEmployeeUsernameAvailability(input.organizationId, username);
      if (availability.error) {
        return { data: null, error: new Error("Não foi possível verificar a disponibilidade do usuário.") };
      }
      if (!availability.available) {
        return { data: null, error: new Error("Este usuário já está em uso.") };
      }
    }
  }

  return invokeEmployeeAccess({
    action: "upsert_employee_access",
    organization_id: input.organizationId,
    employee_id: input.employeeId,
    enabled: input.enabled,
    username: username || null,
    email: username ? authEmailForUsername(username) : emailInput || null,
    password: input.password || undefined,
    role_id: input.roleId || null,
    restrict_by_ip: input.restrictByIp === undefined ? undefined : input.restrictByIp,
    allowed_ips: input.allowedIps,
  });
}

export async function setEmployeeAccessActive(organizationId: string, employeeId: string, isActive: boolean) {
  return supabase.rpc("set_employee_active_state", {
    p_organization_id: organizationId,
    p_employee_id: employeeId,
    p_is_active: isActive,
  });
}


export type PermissionAccess = {
  roleId: string | null;
  roleName: string | null;
  permissions: Array<{
    id: string;
    key: string;
    label: string | null;
    description: string | null;
    module_name: string | null;
    sort_order: number | null;
  }>;
  inheritedPermissionIds: string[];
  individualPermissionIds: string[];
  deniedPermissionIds: string[];
};

export async function getUserPermissionAccess(organizationId: string, userId: string): Promise<PermissionAccess> {
  const [
    { data: membership, error: membershipError },
    { data: permissions, error: permissionsError },
    { data: overrides, error: overridesError },
  ] = await Promise.all([
    supabase.from("organization_members")
      .select("role_id,role:roles(id,name)")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .maybeSingle(),
    supabase.rpc("list_organization_permission_catalog_v1", {
      p_organization_id: organizationId,
    }),
    supabase.from("user_permission_overrides")
      .select("permission_id,is_allowed")
      .eq("organization_id", organizationId)
      .eq("user_id", userId),
  ]);
  const error = membershipError || permissionsError || overridesError;
  if (error) throw error;

  // A mesma regra de escopo usada para cargos também governa usuários:
  // a UI não interpreta módulos, permissões da Union ou situações por conta.
  const visiblePermissions = (permissions || []) as PermissionAccess["permissions"];
  const visiblePermissionIds = new Set(visiblePermissions.map(item => item.id));

  const roleId = membership?.role_id ?? null;
  const { data: inherited, error: inheritedError } = roleId
    ? await supabase.from("role_permissions").select("permission_id").eq("role_id", roleId)
    : { data: [], error: null };
  if (inheritedError) throw inheritedError;

  const roleValue = Array.isArray((membership as any)?.role)
    ? (membership as any).role[0]
    : (membership as any)?.role;

  return {
    roleId,
    roleName: roleValue?.name ?? null,
    permissions: visiblePermissions,
    inheritedPermissionIds: (inherited || [])
      .map((item: any) => String(item.permission_id))
      .filter((permissionId: string) => visiblePermissionIds.has(permissionId)),
    // Preservar concessões antigas que não aparecem no filtro visual atual.
    // O salvamento de outra categoria não pode apagar IDs ocultos por módulo.
    individualPermissionIds: (overrides || [])
      .filter((item: any) => item.is_allowed !== false)
      .map((item: any) => String(item.permission_id)),
    deniedPermissionIds: (overrides || [])
      .filter((item: any) => item.is_allowed === false)
      .map((item: any) => String(item.permission_id)),
  };
}

export async function setUserPermissionOverrides(
  organizationId: string,
  userId: string,
  grantedIds: string[],
  deniedIds: string[] = [],
) {
  const result = await supabase.rpc("set_user_permission_overrides_v2", {
    p_organization_id: organizationId,
    p_user_id: userId,
    p_granted_ids: Array.from(new Set(grantedIds)),
    p_denied_ids: Array.from(new Set(deniedIds)),
  });
  if (!result.error) {
    dispatchCompatibleEvent(PERMISSIONS_CHANGED_EVENT, LEGACY_PERMISSIONS_CHANGED_EVENT);
  }
  return result;
}

export type TestEmployeeRole = { id: string; name: string };
export async function getTestEmployeeOptions(organizationId: string): Promise<{ allowed: boolean; roles: TestEmployeeRole[] }> {
  const { data, error } = await supabase.rpc("test_employee_options", { p_org: organizationId });
  if (error) throw error;
  return { allowed: data?.allowed === true, roles: Array.isArray(data?.roles) ? data.roles : [] };
}

export async function createTestEmployee(input: { organizationId: string; name: string; username: string; password: string; roleId: string }) {
  return invokeEmployeeAccess({
    action: "create_test_employee", organization_id: input.organizationId, full_name: input.name,
    username: normalizeUsername(input.username), password: input.password, role_id: input.roleId,
  });
}
