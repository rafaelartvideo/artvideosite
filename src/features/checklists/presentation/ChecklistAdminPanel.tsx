import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ClipboardCheck, Edit2, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import {
  AdminButton,
  AdminCard,
  AdminIconButton,
  AdminDialog, BtnPrimary,
  BtnSecondary,
  OperationPageHeader,
} from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { EmptyState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import type { ChecklistProfileDraftItem, ChecklistProfileDraftStage, ChecklistStageType } from "../domain/checklist";
import { loadChecklistAdminData, profileEditorFromAdminData, saveChecklistProfile } from "../infrastructure/checklists.repository";

type Props = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

type Draft = { id?: string; name: string; description: string; is_active: boolean; stages: ChecklistProfileDraftStage[] };

const RESPONSE_OPTIONS = [
  { value: "conformity", label: "Conforme / Não conforme" }, { value: "yes_no", label: "Sim / Não" },
  { value: "confirmation", label: "Confirmação" }, { value: "text", label: "Texto" }, { value: "number", label: "Número" },
];
const PHOTO_OPTIONS = [
  { value: "none", label: "Sem foto" }, { value: "optional", label: "Foto opcional" },
  { value: "required", label: "Foto obrigatória" }, { value: "required_on_failure", label: "Obrigatória se houver falha" },
];
const OBSERVATION_OPTIONS = [
  { value: "none", label: "Sem observação" }, { value: "optional", label: "Observação opcional" },
  { value: "required", label: "Observação obrigatória" }, { value: "required_on_failure", label: "Obrigatória se houver falha" },
];
const STAGE_TYPE_OPTIONS = [
  { value: "entry", label: "Entrada" }, { value: "diagnosis", label: "Diagnóstico" },
  { value: "qc", label: "Saída / QC" }, { value: "custom", label: "Personalizada" },
];

function stageCode(name: string, fallback: string) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || fallback;
}
function newItem(sort_order = 0): ChecklistProfileDraftItem {
  return { title: "", description: null, response_type: "conformity", allow_na: true, is_required: true, photo_requirement: "none", observation_requirement: "optional", sort_order, is_active: true };
}
function newStage(name: string, stage_type: ChecklistStageType, code: string, sort_order: number): ChecklistProfileDraftStage {
  return { code, stage_type, name, situation_id: null, block_situation_exit: false, block_resolution: stage_type === "diagnosis", block_completion: stage_type === "qc", sort_order, is_active: true, items: [newItem()] };
}
function newDraft(): Draft {
  return { name: "", description: "", is_active: true, stages: [newStage("Entrada", "entry", "entrada", 0), newStage("Diagnóstico", "diagnosis", "diagnostico", 10), newStage("Saída / QC", "qc", "saida_qc", 20)] };
}

export function ChecklistAdminPanel({ onBack, routeResourceId, routeSubpage, onRouteChange }: Props) {
  const { hasPermission } = useAuth();
  const canView = hasPermission("checklists.view");
  const canManage = hasPermission("checklists.manage");
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.checklists.profiles(), queryFn: loadChecklistAdminData, enabled: canView, staleTime: REFERENCE_DATA_CACHE_TIME, gcTime: REFERENCE_DATA_CACHE_TIME });
  const data = query.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; stages?: string; stageNames?: Record<number, string>; itemTitles?: Record<string, string> }>({});
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 10));
  const [localEditorId, setLocalEditorId] = useState<string | null>(null);
  const editorId = localEditorId || (routeResourceId === "new" || routeSubpage === "edit" ? routeResourceId : null);
  const editorOpen = Boolean(editorId) && canManage;

  const linkedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const equipment of data?.equipmentTypes ?? []) if (equipment.checklist_profile_id) counts.set(equipment.checklist_profile_id, (counts.get(equipment.checklist_profile_id) || 0) + 1);
    return counts;
  }, [data?.equipmentTypes]);

  const profiles = data?.profiles ?? [];
  const totalPages = Math.max(1, Math.ceil(profiles.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedProfiles = profiles.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  useEffect(() => {
    if (!editorOpen) { setDraft(null); setFieldErrors({}); return; }
    if (!data) return;
    if (editorId === "new") { setDraft(current => current || newDraft()); return; }
    const editor = profileEditorFromAdminData(data, String(editorId));
    if (!editor) return;
    setDraft({ id: editor.id, name: editor.name, description: editor.description || "", is_active: editor.is_active, stages: editor.stages.map(stage => ({ ...stage, situation_id: stage.situation_id || null, items: stage.items.map(item => ({ ...item })) })) });
  }, [editorOpen, editorId, data]);
  useEffect(() => {
    if (query.error) setToast({ msg: `Erro ao carregar checklists: ${systemErrorMessage(query.error)}`, type: "error" });
  }, [query.error]);

  const closeEditor = () => { setLocalEditorId(null); if (routeResourceId) onRouteChange?.(null, null); };
  const updateStage = (stageIndex: number, patch: Partial<ChecklistProfileDraftStage>) => setDraft(current => current ? { ...current, stages: current.stages.map((stage, index) => index === stageIndex ? { ...stage, ...patch } : stage) } : current);
  const updateItem = (stageIndex: number, itemIndex: number, patch: Partial<ChecklistProfileDraftItem>) => setDraft(current => current ? { ...current, stages: current.stages.map((stage, index) => index === stageIndex ? { ...stage, items: stage.items.map((item, childIndex) => childIndex === itemIndex ? { ...item, ...patch } : item) } : stage) } : current);
  const addStage = () => setDraft(current => current ? { ...current, stages: [...current.stages, newStage("Nova etapa", "custom", `etapa_${current.stages.length + 1}`, current.stages.length * 10)] } : current);
  const removeStage = (stageIndex: number) => setDraft(current => current ? { ...current, stages: current.stages.filter((_, index) => index !== stageIndex) } : current);
  const moveStage = (stageIndex: number, direction: -1 | 1) => setDraft(current => {
    if (!current) return current;
    const target = stageIndex + direction;
    if (target < 0 || target >= current.stages.length) return current;
    const stages = [...current.stages]; [stages[stageIndex], stages[target]] = [stages[target], stages[stageIndex]];
    return { ...current, stages: stages.map((stage, index) => ({ ...stage, sort_order: index * 10 })) };
  });
  const addItem = (stageIndex: number) => setDraft(current => current ? { ...current, stages: current.stages.map((stage, index) => index === stageIndex ? { ...stage, items: [...stage.items, newItem(stage.items.length * 10)] } : stage) } : current);
  const removeItem = (stageIndex: number, itemIndex: number) => setDraft(current => current ? { ...current, stages: current.stages.map((stage, index) => index === stageIndex ? { ...stage, items: stage.items.filter((_, childIndex) => childIndex !== itemIndex) } : stage) } : current);

  const validate = (value: Draft) => {
    const errors: typeof fieldErrors = {};
    if (!value.name.trim()) errors.name = "Informe o nome do checklist.";
    if (!value.stages.length) errors.stages = "Adicione ao menos uma etapa.";

    const codes = new Map<string, number>();
    const stageNames: Record<number, string> = {};
    const itemTitles: Record<string, string> = {};
    value.stages.forEach((stage, index) => {
      if (!stage.name.trim()) stageNames[index] = `Informe o nome da etapa ${index + 1}.`;
      const code = stage.id ? stage.code : stageCode(stage.name, stage.code || `etapa_${index + 1}`);
      const previousIndex = codes.get(code);
      if (previousIndex !== undefined) {
        stageNames[index] = "Esta etapa gera o mesmo código de outra etapa. Use outro nome.";
        stageNames[previousIndex] = stageNames[previousIndex] || "Esta etapa gera o mesmo código de outra etapa. Use outro nome.";
      }
      codes.set(code, index);
      stage.items.forEach((item, itemIndex) => {
        if (!item.title.trim()) itemTitles[`${index}:${itemIndex}`] = "Informe o título do item.";
      });
    });
    if (Object.keys(stageNames).length) errors.stageNames = stageNames;
    if (Object.keys(itemTitles).length) errors.itemTitles = itemTitles;
    return errors;
  };
  const persist = async (value = draft, close = true) => {
    if (!value || !canManage) return;
    const nextErrors = validate(value);
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      await saveChecklistProfile({ id: value.id, name: value.name, description: value.description, is_active: value.is_active, stages: value.stages.map((stage, index) => ({ ...stage, code: stage.id ? stage.code : stageCode(stage.name, stage.code || `etapa_${index + 1}`), sort_order: index * 10, items: stage.items.map((item, itemIndex) => ({ ...item, sort_order: itemIndex * 10 })) })) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.checklists.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.equipment.all });
      setToast({ msg: value.id ? "Checklist atualizado." : "Checklist criado.", type: "success" });
      if (close) closeEditor();
    } catch (error) { setToast({ msg: `Erro ao salvar checklist: ${systemErrorMessage(error)}`, type: "error" }); }
    finally { setSaving(false); }
  };
  const toggleProfile = async (profileId: string) => {
    if (!data || !canManage) return;
    const editor = profileEditorFromAdminData(data, profileId); if (!editor) return;
    await persist({ id: editor.id, name: editor.name, description: editor.description || "", is_active: !editor.is_active, stages: editor.stages.map(stage => ({ ...stage, items: stage.items.map(item => ({ ...item })) })) }, false);
  };

  if (!canView) return null;

  return <div className="min-w-0 space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {<>
      <OperationPageHeader title="Checklists" subtitle={query.isPending ? "Configure os checklists da operação." : `${profiles.length} checklist${profiles.length === 1 ? "" : "s"} cadastrado${profiles.length === 1 ? "" : "s"}`} onBack={onBack} actions={canManage && <BtnPrimary onClick={() => setLocalEditorId("new")}>Novo</BtnPrimary>} />
      <AdminCard>
        {query.isPending ? <OperationPreparing text="Preparando checklists..." /> : !profiles.length ? <div className="p-8"><EmptyState icon={ClipboardCheck} title="Nenhum checklist cadastrado" message="Crie o primeiro checklist para organizar Entrada, Diagnóstico e Saída/QC dos equipamentos." /></div> : <>
          <div className="overflow-x-auto"><TopTableScrollbar />
            <table className="min-w-[980px]">
              <thead><tr><th className="text-left">Checklist</th><th className="text-left">Descrição</th><th className="text-left">Versão</th><th className="text-left">Equipamentos</th><th className="text-left">Etapas</th><th className="text-left">Itens</th><th className="text-left">Status</th>{canManage && <th className="text-right">Ações</th>}</tr></thead>
              <tbody>{pagedProfiles.map(profile => {
                const stages = data?.stages.filter(stage => stage.profile_id === profile.id) ?? [];
                const itemCount = stages.reduce((total, stage) => total + stage.items.length, 0);
                return <tr key={profile.id}>
                  <td className="font-bold text-[#0d1b2e]">{profile.name}</td>
                  <td className="max-w-sm text-xs text-[#5a6a82]">{profile.description || "—"}</td>
                  <td className="text-xs text-[#5a6a82]">v{profile.version}</td>
                  <td className="text-xs font-semibold text-[#0d1b2e]">{linkedCounts.get(profile.id) || 0}</td>
                  <td className="text-xs text-[#5a6a82]">{stages.length}</td>
                  <td className="text-xs text-[#5a6a82]">{itemCount}</td>
                  <td><StatusBadge status={profile.is_active ? "Ativo" : "Inativo"} /></td>
                  {canManage && <td><div className="flex items-center justify-end gap-1"><AdminIconButton ariaLabel="Editar checklist" title="Editar checklist" onClick={() => setLocalEditorId(profile.id)}><Edit2 size={14} /></AdminIconButton><AdminActiveStateButton active={profile.is_active} entityLabel="checklist" onClick={() => void toggleProfile(profile.id)} /></div></td>}
                </tr>;
              })}</tbody>
            </table>
          </div>
          <PaginationBar page={safePage} pageSize={pageSize} totalItems={profiles.length} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} />
        </>}
      </AdminCard>
      
    </>}

    {editorOpen && draft && <AdminDialog className="max-w-6xl" footer={<div className="flex justify-end gap-2"><BtnSecondary onClick={closeEditor} disabled={saving}>Cancelar</BtnSecondary><BtnPrimary disabled={saving} onClick={() => void persist()}>{saving ? "Salvando..." : "Salvar"}</BtnPrimary></div>} open onClose={() => { if (!saving) closeEditor(); }} title={draft.id ? "Editar checklist" : "Novo checklist"} description="Configure etapas, situação vinculada, bloqueios e itens técnicos">
      <div className="space-y-5 p-5">
        <section className="overflow-hidden rounded-2xl border border-[#0d1b2e]/10 bg-white">
          <div className="flex flex-col gap-3 border-b border-[#0d1b2e]/8 bg-[#f8fafc] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div><h3 className="text-sm font-black text-[#0d1b2e]">Checklist</h3><p className="mt-1 text-xs text-[#6b7c93]">Defina a identificação e disponibilidade deste checklist.</p>{fieldErrors.stages && <p className="mt-2 text-[11px] font-semibold text-red-600">{fieldErrors.stages}</p>}</div>
            <div className="flex justify-end"><FToggle label="Checklist ativo" checked={draft.is_active} onChange={checked => setDraft(current => current ? { ...current, is_active: checked } : current)} /></div>
          </div>
          <div className="grid gap-4 p-5 lg:grid-cols-2"><FInput label="Nome do checklist" value={draft.name} error={fieldErrors.name} onChange={event => { setFieldErrors(current => ({ ...current, name: undefined })); setDraft(current => current ? { ...current, name: event.target.value } : current); }} placeholder="Ex.: Televisor — Padrão" /><FInput label="Descrição" value={draft.description} onChange={event => setDraft(current => current ? { ...current, description: event.target.value } : current)} /></div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-[#0d1b2e]/10 bg-white">
          <div className="flex flex-col gap-3 border-b border-[#0d1b2e]/8 bg-[#f8fafc] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#0057e7]/15 bg-[#eef5ff] text-[#0057e7]"><ClipboardCheck size={18} /></div>
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-black text-[#0d1b2e]">Etapas do checklist</h3><span className="rounded-full border border-[#0057e7]/15 bg-[#eaf2ff] px-2.5 py-0.5 text-[10px] font-black text-[#0057e7]">{draft.stages.length} {draft.stages.length === 1 ? "etapa" : "etapas"}</span></div><p className="mt-1 text-xs leading-5 text-[#6b7c93]">Organize o fluxo, vincule situações da OS e defina os bloqueios de cada etapa.</p></div>
            </div>
            <AdminButton className="w-full justify-center sm:w-auto" onClick={addStage}><Plus size={17} /> Nova etapa</AdminButton>
          </div>

          <div className="grid gap-5 p-5 xl:grid-cols-2">{draft.stages.map((stage, stageIndex) => <AdminCard key={`${stage.id || stage.code}-${stageIndex}`} className="h-full overflow-hidden shadow-none">
            <div className="border-b border-[#0d1b2e]/8 bg-[#f8fafc] p-4"><div className="flex flex-col gap-3 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><FInput label={`Nome da etapa ${stageIndex + 1}`} value={stage.name} error={fieldErrors.stageNames?.[stageIndex]} onChange={event => { setFieldErrors(current => ({ ...current, stageNames: { ...current.stageNames, [stageIndex]: undefined } })); updateStage(stageIndex, { name: event.target.value }); }} placeholder="Ex.: Entrada" /></div><div className="flex shrink-0 items-center justify-center gap-1.5 sm:pt-5">
              <AdminIconButton disabled={stageIndex === 0} onClick={() => moveStage(stageIndex, -1)} title="Mover etapa para cima" ariaLabel="Mover etapa para cima" className="h-10 w-10"><ArrowUp size={15} /></AdminIconButton>
              <AdminIconButton disabled={stageIndex === draft.stages.length - 1} onClick={() => moveStage(stageIndex, 1)} title="Mover etapa para baixo" ariaLabel="Mover etapa para baixo" className="h-10 w-10"><ArrowDown size={15} /></AdminIconButton>
              <AdminIconButton variant="danger" onClick={() => removeStage(stageIndex)} title="Excluir etapa" ariaLabel="Excluir etapa" className="h-10 w-10"><Trash2 size={15} /></AdminIconButton>
            </div></div></div>
            <div className="space-y-4 p-4">
              <div className="grid gap-3 sm:grid-cols-2"><FSelect label="Tipo" value={stage.stage_type} onChange={(event: any) => updateStage(stageIndex, { stage_type: event.target.value as ChecklistStageType })} options={STAGE_TYPE_OPTIONS} /><FSelect label="Situação da OS" value={stage.situation_id || ""} onChange={(event: any) => updateStage(stageIndex, { situation_id: event.target.value || null })} options={[{ value: "", label: "Sem vínculo" }, ...(data?.situations ?? []).map(item => ({ value: item.id, label: item.name }))]} /></div>
              <div className="grid gap-2 rounded-xl border border-[#0d1b2e]/8 bg-[#f8fafc] p-3 sm:grid-cols-2"><FToggle label="Bloquear saída da situação" checked={stage.block_situation_exit} onChange={checked => updateStage(stageIndex, { block_situation_exit: checked })} /><FToggle label="Bloquear Solucionar OS" checked={stage.block_resolution} onChange={checked => updateStage(stageIndex, { block_resolution: checked })} /><div className="sm:col-span-2"><FToggle label="Bloquear Concluir OS" checked={stage.block_completion} onChange={checked => updateStage(stageIndex, { block_completion: checked })} /></div></div>
              <div className="space-y-3"><div className="flex items-center justify-between gap-3 border-t border-[#0d1b2e]/8 pt-3"><div className="flex min-w-0 flex-wrap items-baseline gap-2 text-[#0057e7]"><strong className="text-xs uppercase tracking-wide">Itens</strong><span className="text-[11px] font-bold">{stage.items.length} {stage.items.length === 1 ? "item" : "itens"}</span></div><AdminButton variant="secondary" className="h-10 border-[#0057e7]/30 px-3 text-[#0057e7] hover:bg-[#eef5ff] hover:text-[#0057e7]" onClick={() => addItem(stageIndex)}><Plus size={17} /> Item</AdminButton></div>
                {stage.items.map((item, itemIndex) => <div key={`${item.id || "new"}-${itemIndex}`} className="rounded-xl border border-[#0d1b2e]/10 bg-white p-3"><div className="mb-3 flex items-center justify-between gap-2"><span className="text-xs font-bold text-[#0d1b2e]">Item {itemIndex + 1}</span><button type="button" onClick={() => removeItem(stageIndex, itemIndex)} className="rounded-md p-1.5 text-red-600 transition-colors hover:bg-red-50" title="Excluir item"><Trash2 size={14} /></button></div>
                  <div className="grid gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><FInput label="Título" value={item.title} error={fieldErrors.itemTitles?.[`${stageIndex}:${itemIndex}`]} onChange={event => { setFieldErrors(current => ({ ...current, itemTitles: { ...current.itemTitles, [`${stageIndex}:${itemIndex}`]: undefined } })); updateItem(stageIndex, itemIndex, { title: event.target.value }); }} /></div><FSelect label="Resposta" value={item.response_type} onChange={(event: any) => updateItem(stageIndex, itemIndex, { response_type: event.target.value })} options={RESPONSE_OPTIONS} /><FSelect label="Foto" value={item.photo_requirement} onChange={(event: any) => updateItem(stageIndex, itemIndex, { photo_requirement: event.target.value })} options={PHOTO_OPTIONS} /><FSelect label="Observação" value={item.observation_requirement} onChange={(event: any) => updateItem(stageIndex, itemIndex, { observation_requirement: event.target.value })} options={OBSERVATION_OPTIONS} /><div className="flex flex-wrap items-end gap-4 pb-1"><FToggle label="Obrigatório" checked={item.is_required} onChange={checked => updateItem(stageIndex, itemIndex, { is_required: checked })} /><FToggle label="Permitir N/A" checked={item.allow_na} onChange={checked => updateItem(stageIndex, itemIndex, { allow_na: checked })} /></div><div className="sm:col-span-2"><FInput label="Instrução / descrição" value={item.description || ""} onChange={event => updateItem(stageIndex, itemIndex, { description: event.target.value || null })} /></div></div>
                </div>)}
              </div>
            </div>
          </AdminCard>)}</div>
        </section>
      </div>
      
    </AdminDialog>}
  </div>;
}

