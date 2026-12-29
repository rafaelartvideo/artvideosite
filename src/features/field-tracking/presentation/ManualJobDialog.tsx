import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { createManualJob, type ManualJobInput } from "../infrastructure/logistics-costs.repository";

const OPERATIONS = [{ value: "pickup", label: "Coleta" }, { value: "delivery", label: "Entrega" }, { value: "service", label: "Outro serviço" }];
const PRIORITIES = [{ value: "0", label: "Normal" }, { value: "1", label: "Alta" }, { value: "2", label: "Urgente" }];
const localValue = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export type ManualJobPreset = { address?: string; operation?: ManualJobInput["operation"] };

/** Operação logística sem Ordem de Serviço. Não altera situação de OS. */
export function ManualJobDialog({ org, preset, onClose, onCreated }: { org: string; preset?: ManualJobPreset; onClose: () => void; onCreated?: (id: string, job: ManualJobInput) => void }) {
  const queryClient = useQueryClient();
  // O identificador fica fixo na tela: reenviar depois de uma falha não duplica.
  const [form, setForm] = useState<ManualJobInput>(() => ({
    id: crypto.randomUUID(), operation: preset?.operation ?? "pickup", contact: "", phone: "", description: "", address: preset?.address ?? "",
    window_start: localValue(new Date(Date.now() + 15 * 60000)), window_end: localValue(new Date(Date.now() + 4 * 3600000)),
    notes: "", priority: 0, generates_pay: true, requires_evidence: true,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<ManualJobInput>) => setForm(current => ({ ...current, ...patch }));
  const windowValid = Date.parse(form.window_end) > Date.parse(form.window_start) && Date.parse(form.window_end) > Date.now();
  const valid = form.contact.trim().length >= 2 && form.description.trim().length >= 2 && form.address.trim().length >= 5 && windowValid;
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const job = { ...form, window_start: new Date(form.window_start).toISOString(), window_end: new Date(form.window_end).toISOString() };
      const id = await createManualJob(org, job);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["logistics-jobs", org] }),
        queryClient.invalidateQueries({ queryKey: ["logistics-route-jobs", org] }),
      ]);
      notifyAdmin("Operação criada.", "success");
      onCreated?.(id, job);
      onClose();
    } catch (caught) {
      setError(systemErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  return <AdminDialog open onClose={() => { if (!busy) onClose(); }} title="Nova operação manual" description="Sem Ordem de Serviço. Não altera a situação de nenhuma OS." className="max-w-lg"
    footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton><AdminButton type="submit" form="manual-job-form" loading={busy} disabled={busy || !valid}>Criar operação</AdminButton></div>}>
    <form id="manual-job-form" className="grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <FSelect label="Tipo" required value={form.operation} options={OPERATIONS} onChange={(e: any) => set({ operation: e.target.value })} />
      <FSelect label="Prioridade" value={String(form.priority)} options={PRIORITIES} onChange={(e: any) => set({ priority: Number(e.target.value) })} />
      <FInput label="Contato" required maxLength={200} value={form.contact} onChange={(e: any) => set({ contact: e.target.value })} />
      <FInput label="Telefone" type="tel" maxLength={30} value={form.phone} onChange={(e: any) => set({ phone: e.target.value })} />
      <div className="sm:col-span-2"><FInput label="O que será feito" required maxLength={500} placeholder="Equipamento, documento ou serviço" value={form.description} onChange={(e: any) => set({ description: e.target.value })} /></div>
      <div className="sm:col-span-2"><FInput label="Endereço" required maxLength={1000} placeholder="Rua, número, bairro, cidade, UF, CEP" value={form.address} onChange={(e: any) => set({ address: e.target.value })} /></div>
      <FInput label="Janela a partir de" type="datetime-local" required value={form.window_start} onChange={(e: any) => set({ window_start: e.target.value })} />
      <FInput label="Janela até" type="datetime-local" required value={form.window_end} onChange={(e: any) => set({ window_end: e.target.value })} />
      <div className="sm:col-span-2"><FTextarea label="Observações" maxLength={1000} value={form.notes} onChange={(e: any) => set({ notes: e.target.value })} /></div>
      <FToggle label="Gera remuneração" checked={form.generates_pay} onChange={generates_pay => set({ generates_pay })} />
      <FToggle label="Exige foto de evidência" checked={form.requires_evidence} onChange={requires_evidence => set({ requires_evidence })} />
      {!windowValid && <p className="text-xs text-amber-700 dark:text-amber-300 sm:col-span-2">A janela precisa terminar no futuro e depois do início.</p>}
      {error && <p role="alert" className="text-sm text-red-600 sm:col-span-2">{error}</p>}
    </form>
  </AdminDialog>;
}
