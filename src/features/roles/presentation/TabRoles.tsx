import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { useEffect, useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import {
  createRole,
  getRolePermissionIds,
  listPermissions,
  listRoleMembers,
  listRoles,
  type RoleMemberRecord,
  updateRole,
  saveRolePermissions,
} from "../infrastructure/roles.repository";
import {
  permissionDependencies,
  type PermissionRecord,
} from "@/features/employees/domain/permission-taxonomy";
import {
  AdminCard,
  AdminDialog, BtnPrimary,
  BtnSecondary,
  OperationPageHeader,
  Section,
} from "@/shared/ui/admin/AdminLayout";
import { FInput, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { EmptyState, LoadingState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { PermissionMatrix } from "./PermissionMatrix";
import { systemErrorMessage } from "@/shared/domain/error-message";

export type RolesRouteProps = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

type RoleRecord = {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  is_active: boolean;
  sort_order: number;
};

type FormState = {
  name: string;
  description: string;
  is_active: boolean;
  selected: string[];
};

const emptyForm = (): FormState => ({
  name: "",
  description: "",
  is_active: true,
  selected: [],
});

// O resumo utiliza nome + um sobrenome; o modal conserva o nome completo.
function shortMemberName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 3) return parts.join(" ");
  let surnameIndex = 1;
  while (surnameIndex < parts.length - 1 && /^(de|da|do|das|dos|e)$/i.test(parts[surnameIndex])) surnameIndex++;
  return parts.slice(0, surnameIndex + 1).join(" ");
}

type DisplayRoleMember = { id: string; fullName: string; shortName: string };

export function TabRoles({ onBack, routeResourceId, onRouteChange }: RolesRouteProps) {
  const { hasPermission, activeOrganizationId, organizations } = useAuth();
  const canView = hasPermission("roles.view");
  const canViewTable = hasPermission("roles.table.view");
  const canViewDetails = hasPermission("roles.details.view");
  const canCreate = hasPermission("roles.create");
  const canEdit = hasPermission("roles.edit");
  const canManagePermissions = hasPermission("roles.permissions.manage");

  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [permissions, setPermissions] = useState<PermissionRecord[]>([]);
  const [roleMembers, setRoleMembers] = useState<RoleMemberRecord[]>([]);
  const [selectedMembersRoleId, setSelectedMembersRoleId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [permissionListReady, setPermissionListReady] = useState(false);
  const [editing, setEditing] = useState<RoleRecord | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [nameError, setNameError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 10));
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  const [localEditorId, setLocalEditorId] = useState<string | null>(null);
  const editorId = localEditorId || routeResourceId;
  const editorOpen = Boolean(editorId) && (editorId === "new" ? canCreate : canViewDetails);
  const roleBeingEdited = roles.find(item => item.id === editorId) ?? null;
  const catalogReady = !loading && permissions.length > 0;
  const activeCompany = organizations.find(organization => organization.organization_id === activeOrganizationId);
  const hasPlatformOperatorAccess = activeCompany?.is_platform_operator !== true
    && organizations.some(organization => organization.is_platform_operator && organization.is_direct_member);
  const membersByRole = useMemo(() => {
    const grouped = new Map<string, DisplayRoleMember[]>();
    for (const member of roleMembers) {
      if (!member.role_id) continue;
      const fullName = member.profile?.full_name?.trim() || "Usuário sem nome";
      const list = grouped.get(member.role_id) || [];
      list.push({ id: member.user_id, fullName, shortName: shortMemberName(fullName) });
      grouped.set(member.role_id, list);
    }
    for (const list of grouped.values()) {
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, "pt-BR", { sensitivity: "base" }));
    }
    return grouped;
  }, [roleMembers]);
  const selectedMembersRole = roles.find(role => role.id === selectedMembersRoleId) || null;
  const selectedMembers = selectedMembersRoleId ? membersByRole.get(selectedMembersRoleId) || [] : [];

  const load = async () => {
    if (!activeOrganizationId || !canView) {
      setRoles([]);
      setPermissions([]);
      setRoleMembers([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [rolesResult, permissionsResult, membersResult] = await Promise.all([
      listRoles(activeOrganizationId),
      listPermissions(activeOrganizationId),
      listRoleMembers(activeOrganizationId),
    ]);
    setLoading(false);
    const error = rolesResult.error || permissionsResult.error || membersResult.error;
    if (error) {
      setToast({ msg: `Erro ao carregar funções: ${systemErrorMessage(error)}`, type: "error" });
      return;
    }
    setRoles((rolesResult.data || []) as RoleRecord[]);
    setPermissions((permissionsResult.data || []) as PermissionRecord[]);
    setRoleMembers(membersResult.data || []);
  };

  useEffect(() => {
    setSelectedMembersRoleId(null);
    void load();
  }, [activeOrganizationId, canView]);

  useEffect(() => {
    let cancelled = false;
    if (!editorOpen) {
      setPermissionListReady(false);
      setEditing(null);
      setForm(emptyForm());
      setNameError("");
      return () => { cancelled = true; };
    }
    if (editorId === "new") {
      setPermissionListReady(true);
      setEditing(null);
      setForm(emptyForm());
      setNameError("");
      return () => { cancelled = true; };
    }
    const role = roleBeingEdited;
    if (!role || !canViewDetails) return () => { cancelled = true; };
    setEditing(role);
    setPermissionListReady(false);
    setNameError("");
    setForm({ name: role.name, description: role.description || "", is_active: role.is_active !== false, selected: [] });
    void getRolePermissionIds(role.id).then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        setToast({ msg: `Erro ao carregar permissões: ${systemErrorMessage(error)}`, type: "error" });
        return;
      }
      setForm(current => ({ ...current, selected: (data || []).map((item: any) => String(item.permission_id)) }));
      setPermissionListReady(true);
    });
    return () => { cancelled = true; };
  }, [editorOpen, editorId, roleBeingEdited?.id, canViewDetails]);

  const permissionByKey = useMemo(
    () => new Map(permissions.map(permission => [permission.key, permission])),
    [permissions],
  );

  const addDependencies = (selected: Set<string>, key: string, visited = new Set<string>()) => {
    if (visited.has(key)) return;
    visited.add(key);
    permissionDependencies(key).forEach(requiredKey => {
      const required = permissionByKey.get(requiredKey);
      if (!required) return;
      selected.add(required.id);
      addDependencies(selected, required.key, visited);
    });
  };

  const dependsOn = (candidateKey: string, targetKey: string, visited = new Set<string>()): boolean => {
    if (candidateKey === targetKey) return true;
    if (visited.has(candidateKey)) return false;
    visited.add(candidateKey);
    return permissionDependencies(candidateKey).some(required => required === targetKey || dependsOn(required, targetKey, visited));
  };

  const removeWithDependents = (selected: Set<string>, permission: PermissionRecord) => {
    selected.delete(permission.id);
    permissions.forEach(candidate => {
      if (candidate.id !== permission.id && selected.has(candidate.id) && dependsOn(candidate.key, permission.key)) {
        selected.delete(candidate.id);
      }
    });
  };

  const togglePermission = (permission: PermissionRecord) => {
    if (!canManagePermissions) return;
    setForm(current => {
      const selected = new Set(current.selected);
      if (selected.has(permission.id)) removeWithDependents(selected, permission);
      else {
        selected.add(permission.id);
        addDependencies(selected, permission.key);
      }
      return { ...current, selected: Array.from(selected) };
    });
  };

  const toggleGroup = (items: PermissionRecord[]) => {
    if (!canManagePermissions) return;
    setForm(current => {
      const selected = new Set(current.selected);
      const allSelected = items.length > 0 && items.every(item => selected.has(item.id));
      if (allSelected) items.forEach(item => removeWithDependents(selected, item));
      else items.forEach(item => {
        selected.add(item.id);
        addDependencies(selected, item.key);
      });
      return { ...current, selected: Array.from(selected) };
    });
  };

  const closeEditor = () => { setLocalEditorId(null); if (routeResourceId) onRouteChange?.(null, null); };
  const openNew = () => canCreate && setLocalEditorId("new");
  const openRole = (role: RoleRecord) => canViewDetails && setLocalEditorId(role.id);

  const save = async () => {
    if (!activeOrganizationId || saving || !permissionListReady || !catalogReady) return;
    const creating = !editing;
    if (creating && !canCreate) return;
    if (!creating && !canEdit && !canManagePermissions) return;
    if (!form.name.trim()) {
      setNameError("Informe o nome da função.");
      return;
    }
    setNameError("");

    setSaving(true);
    try {
      const roleId = editing?.id || crypto.randomUUID();
      if (creating) {
        const { error } = await createRole(activeOrganizationId, {
          id: roleId,
          name: form.name.trim(),
          description: form.description.trim() || null,
          is_active: form.is_active,
          is_system: false,
          sort_order: roles.length,
        });
        if (error) throw error;
      } else if (canEdit) {
        const { error } = await updateRole(roleId, activeOrganizationId, {
          name: editing?.is_system ? editing.name : form.name.trim(),
          description: form.description.trim() || null,
          is_active: form.is_active,
        });
        if (error) throw error;
      }

      if (canManagePermissions) {
        const visibleIds = permissions.map(item => item.id);
        const visibleSet = new Set(visibleIds);
        const selectedVisible = form.selected.filter(id => visibleSet.has(id));
        const { error } = await saveRolePermissions(roleId, selectedVisible, visibleIds);
        if (error) throw error;

        // Confirma a persistência real antes de anunciar sucesso. Permissões fora
        // do catálogo são preservadas pelo RPC, mas as exibidas devem coincidir.
        const verification = await getRolePermissionIds(roleId);
        if (verification.error) throw verification.error;
        const persistedIds = new Set((verification.data || []).map(item => String(item.permission_id)));
        const expectedIds = new Set(selectedVisible);
        if (visibleIds.some(id => persistedIds.has(id) !== expectedIds.has(id))) {
          throw new Error("As permissões salvas não correspondem à seleção. Recarregue a função e tente novamente.");
        }
      }

      setToast({ msg: creating ? "Função criada." : "Função atualizada.", type: "success" });
      await load();
      closeEditor();
    } catch (error) {
      setToast({ msg: `Erro ao salvar função: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(roles.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRoles = [...roles].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { sensitivity: "base" }))
    .slice(0, safePage * pageSize);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  if (!canView) return null;

  const renderEditor = () => {
    if (!editorOpen) return null;
    if (editorId !== "new" && !editing) {
      return <AdminDialog open onClose={() => { if (!saving) closeEditor(); }} title="Funções e Permissões" preparing preparingText="Preparando funções e permissões..."><div /></AdminDialog>;
    }
    const creating = editorId === "new";
    return <AdminDialog className="!max-w-[1280px]" footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={closeEditor} disabled={saving}>Cancelar</BtnSecondary>
        {(creating ? canCreate : canEdit || canManagePermissions) && <BtnPrimary onClick={save} disabled={!permissionListReady || !catalogReady} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}
      </div>}
      open
      onClose={() => { if (!saving) closeEditor(); }}
      title={creating ? "Nova função" : form.name || "Editar função"}
      description="Defina o perfil-base e as permissões herdadas pelos usuários vinculados."
    >
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      <div className="space-y-5 p-4 sm:p-5">
        <Section title="Dados da função">
          <div className="grid gap-4 sm:grid-cols-2">
            <FInput label="Nome" required disabled={Boolean(editing?.is_system) || (!creating && !canEdit)} error={nameError} value={form.name} onChange={(event: any) => { setNameError(""); setForm(current => ({ ...current, name: event.target.value })); }} />
            <div className="sm:col-span-2"><FTextarea label="Descrição" disabled={!creating && !canEdit} value={form.description} onChange={(event: any) => setForm(current => ({ ...current, description: event.target.value }))} /></div>
            <FToggle label="Função ativa" disabled={!creating && !canEdit} checked={form.is_active} onChange={value => setForm(current => ({ ...current, is_active: value }))} />
          </div>
        </Section>

        <Section title="Permissões">
          {hasPlatformOperatorAccess && <p className="mb-3 text-xs text-[#65748b]">
            Os acessos administrativos da operadora da plataforma são independentes das permissões desta função.
            Para verificar as restrições de um cargo, utilize uma conta que tenha somente acesso à empresa.
          </p>}
          {permissionListReady && catalogReady ? <PermissionMatrix
            permissions={permissions}
            selectedIds={new Set(form.selected)}
            canManage={canManagePermissions}
            onToggle={togglePermission}
            onToggleMany={toggleGroup}
          /> : <OperationPreparing text="Preparando permissões da função..." />}
        </Section>
      </div>
      
    </AdminDialog>;
  };

  return <div className="min-w-0 space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    <OperationPageHeader
      title="Funções e Permissões"
      onBack={onBack}
      actions={canCreate && <BtnPrimary onClick={openNew}>Novo</BtnPrimary>}
      subtitle="Configure os perfis-base e os acessos herdados pelos funcionários."
    />

    {canViewTable && <AdminProgressiveTable loadedCount={pagedRoles.length} totalCount={roles.length} countLabel="perfis" hasActiveFilters={false} hasMore={safePage < totalPages} loadingMore={false} onLoadMore={() => setPage(p => Math.min(p + 1, totalPages))} onRetry={() => undefined}>
      {loading ? <OperationPreparing text="Preparando funções e permissões..." /> : roles.length === 0 ? <EmptyState icon={ShieldCheck} title="Nenhuma função cadastrada" message="Cadastre a primeira função para definir permissões." /> : <>
        <div className="overflow-x-auto"><TopTableScrollbar />
          <table className="min-w-[720px]">
            <thead><tr><th className="text-left">Função</th><th className="text-left">Descrição</th><th className="text-left">Vinculados</th><th className="text-left">Status</th></tr></thead>
            <tbody>{pagedRoles.map(role => <tr key={role.id} onClick={() => openRole(role)} className={canViewDetails ? "cursor-pointer" : undefined}>
              <td className="font-bold text-[#0d1b2e]">{role.name}</td>
              <td className="max-w-sm text-xs text-[#5a6a82]">{role.description || "—"}</td>
              <td className="max-w-[320px] text-xs">
                {(() => {
                  const members = membersByRole.get(role.id) || [];
                  if (!members.length) return <span className="text-muted-foreground">Nenhum funcionário</span>;
                  const preview = members.slice(0, 3).map(member => member.shortName).join(", ")
                    + (members.length > 3 ? ", ..." : "");
                  return <button type="button"
                    className="block w-full max-w-[300px] truncate text-left font-medium text-primary hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    title="Ver todos os funcionários vinculados"
                    aria-label={`Ver todos os ${members.length} funcionários do perfil ${role.name}`}
                    onClick={event => { event.stopPropagation(); setSelectedMembersRoleId(role.id); }}>
                    {preview}
                  </button>;
                })()}
              </td>
              <td><StatusBadge status={role.is_active ? "Ativo" : "Inativo"} /></td>
              
            </tr>)}</tbody>
          </table>
        </div>
        
      </>}
    </AdminProgressiveTable>}
    {renderEditor()}
    <AdminDialog
      open={Boolean(selectedMembersRole)}
      onClose={() => setSelectedMembersRoleId(null)}
      title="Funcionários vinculados"
      description={selectedMembersRole ? `${selectedMembersRole.name} · ${selectedMembers.length} ${selectedMembers.length === 1 ? "funcionário" : "funcionários"}` : undefined}
      className="max-w-lg"
      footer={<div className="flex justify-end"><BtnSecondary onClick={() => setSelectedMembersRoleId(null)}>Fechar</BtnSecondary></div>}
    >
      <ul className="divide-y divide-border">
        {selectedMembers.map(member => <li key={member.id} className="py-3 first:pt-0 last:pb-0">
          <p className="text-sm font-semibold text-foreground">{member.shortName}</p>
          {member.fullName !== member.shortName && <p className="mt-0.5 text-xs text-muted-foreground">{member.fullName}</p>}
        </li>)}
      </ul>
    </AdminDialog>
    
  </div>;
}
