import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Eye, FileSignature } from "lucide-react";
import { PRINT_FIELD_REGISTRY, normalizePrintSelectedFields } from "../domain/print-field-registry";
import { cn } from "@/shared/domain/formatters";
import { AdminSelect, FDecimalInput, FIntegerInput, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminCard, AdminCardContent, AdminCardHeader, OperationActionFooter, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { PrintTemplatePreview } from "./PrintTemplatePreview";
import type { EmployeeSignatureSource, PrintTemplateEditorValue } from "../domain/print-template";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";

const inRange = (value: unknown, min: number, max: number, integer = false) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= min && numeric <= max && (!integer || Number.isInteger(numeric));
};

const TTL_PRESETS = new Set([24, 48, 72, 168]);

function isRequiredSignatureField(value: PrintTemplateEditorValue, key: string) {
  if (!value.allow_online_signature) return false;
  return (key === "signatures.customer" && value.require_external_signature)
    || (key === "signatures.employee" && value.require_employee_signature);
}

function normalizeEditorValue(value: PrintTemplateEditorValue): PrintTemplateEditorValue {
  const selectedFields = normalizePrintSelectedFields(value.selectedFields);
  if (value.allow_online_signature && value.require_external_signature) selectedFields.add("signatures.customer");
  if (value.allow_online_signature && value.require_employee_signature) selectedFields.add("signatures.employee");
  return { ...value, layout: { ...value.layout }, selectedFields };
}

export function PrintTemplateEditor({ initialValue, onCancel, onSave, saving }: { initialValue: PrintTemplateEditorValue; onCancel: () => void; onSave: (value: PrintTemplateEditorValue) => Promise<unknown>; saving: boolean }) {
  const [value, setValue] = useState<PrintTemplateEditorValue>(() => normalizeEditorValue(initialValue));
  const [expanded, setExpanded] = useState<Set<string>>(new Set(PRINT_FIELD_REGISTRY.slice(0, 3).map(section => section.key)));

  useEffect(() => {
    setValue(normalizeEditorValue(initialValue));
  }, [initialValue]);

  const selectedCount = value.selectedFields.size;
  const selectedSections = useMemo(() => PRINT_FIELD_REGISTRY.filter(section => section.fields.some(field => value.selectedFields.has(field.key))), [value.selectedFields]);
  const alphabeticalSections = useMemo(() => [...PRINT_FIELD_REGISTRY]
    .sort((a,b)=>a.label.localeCompare(b.label,"pt-BR",{sensitivity:"base"})), []);
  const ttlPreset = TTL_PRESETS.has(value.signature_link_ttl_hours) ? String(value.signature_link_ttl_hours) : "custom";

  const setSignatureConfig = (patch: Partial<PrintTemplateEditorValue>) => setValue(current => normalizeEditorValue({ ...current, ...patch }));

  const toggleField = (key: string) => setValue(current => {
    if (isRequiredSignatureField(current, key)) return current;
    const fields = new Set(current.selectedFields);
    if (key === "quote_items.title" && fields.has(key)) fields.delete("quote_items.service_description");
    fields.has(key) ? fields.delete(key) : fields.add(key);
    return { ...current, selectedFields: normalizePrintSelectedFields(fields) };
  });

  const toggleSection = (sectionKey: string) => {
    const section = PRINT_FIELD_REGISTRY.find(item => item.key === sectionKey);
    if (!section) return;
    setValue(current => {
      const fields = new Set(current.selectedFields);
      const allSelected = section.fields.every(field => fields.has(field.key));
      section.fields.forEach(field => {
        if (allSelected) {
          if (!isRequiredSignatureField(current, field.key)) fields.delete(field.key);
        } else {
          fields.add(field.key);
        }
      });
      return { ...current, selectedFields: normalizePrintSelectedFields(fields) };
    });
  };

  const save = async () => {
    if (!value.name.trim()) { notifyAdmin("Informe o nome do documento.", "error"); return; }
    if (value.allow_online_signature && !value.require_external_signature && !value.require_employee_signature) { notifyAdmin("Selecione pelo menos uma assinatura obrigatória para o envio online.", "error"); return; }
    if (value.allow_online_signature && !inRange(value.signature_link_ttl_hours, 1, 720, true)) { notifyAdmin("A validade do link deve ficar entre 1 e 720 horas.", "error"); return; }
    if (value.allow_online_signature && value.require_employee_signature && !value.employee_signature_source) { notifyAdmin("Selecione de qual funcionário virá a assinatura automática.", "error"); return; }
    if (!selectedCount) { notifyAdmin("Selecione pelo menos um campo para o documento.", "error"); return; }
    if (![value.margin_top, value.margin_right, value.margin_bottom, value.margin_left].every(item => Number.isFinite(Number(item)) && Number(item) >= 0)) { notifyAdmin("As margens devem ser números válidos, iguais ou maiores que zero.", "error"); return; }
    if (!inRange(value.layout.body_font_size, 7, 18, true)) { notifyAdmin("O tamanho do texto deve estar entre 7 e 18 pt.", "error"); return; }
    if (!inRange(value.layout.label_font_size, 6, 14, true)) { notifyAdmin("O tamanho dos rótulos deve estar entre 6 e 14 pt.", "error"); return; }
    if (!inRange(value.layout.section_title_font_size, 8, 18, true)) { notifyAdmin("O título das seções deve estar entre 8 e 18 pt.", "error"); return; }
    if (!inRange(value.layout.line_height, 1.2, 2)) { notifyAdmin("A altura da linha deve estar entre 1,2 e 2.", "error"); return; }
    if (!inRange(value.layout.section_spacing, 0, 40, true)) { notifyAdmin("O espaço entre seções deve estar entre 0 e 40 px.", "error"); return; }
    if (!inRange(value.layout.field_spacing, 0, 30, true)) { notifyAdmin("O espaço entre campos deve estar entre 0 e 30 px.", "error"); return; }
    try {
      await onSave(normalizeEditorValue(value));
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível salvar o modelo de impressão."), "error");
    }
  };

  return <div className="space-y-5">

    <div className="grid items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(420px,520px)]">
      <div className="space-y-5">
        <AdminCard>
          <AdminCardContent>
            <h3 className="font-black text-[#0d1b2e]">Configuração</h3>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <Field label="Nome"><input className={INPUT} value={value.name} onChange={e => setValue(v => ({ ...v, name: e.target.value }))} placeholder="Ex.: Ordem de Serviço" /></Field>
              <Field label="Tipo"><AdminSelect value={value.document_type} onValueChange={document_type => setValue(v => ({ ...v, document_type }))} ariaLabel="Tipo" options={[{ value: "OS", label: "Ordem de Serviço" }, { value: "ENTRADA", label: "Entrada" }, { value: "ORCAMENTO", label: "Orçamento" }, { value: "SAIDA_DEVOLUCAO", label: "Saída / Devolução" }, { value: "LAUDO", label: "Laudo técnico" }, { value: "COMPROVANTE", label: "Comprovante" }, { value: "CUSTOM", label: "Personalizado" }]} /></Field>
              <Field label="Descrição" wide><textarea className={cn(INPUT, "min-h-20 resize-y")} value={value.description} onChange={e => setValue(v => ({ ...v, description: e.target.value }))} /></Field>
              <Field label="Orientação"><AdminSelect value={value.orientation} onValueChange={orientation => setValue(v => ({ ...v, orientation: orientation as typeof v.orientation }))} ariaLabel="Orientação" options={[{ value: "portrait", label: "Retrato" }, { value: "landscape", label: "Paisagem" }]} /></Field>
              <Field label="Papel"><AdminSelect value={value.paper_size} onValueChange={() => undefined} disabled ariaLabel="Papel" options={[{ value: "A4", label: "A4" }]} /></Field>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">{(["margin_top", "margin_right", "margin_bottom", "margin_left"] as const).map((key, index) => <Field key={key} label={["Margem superior (mm)", "Direita (mm)", "Inferior (mm)", "Esquerda (mm)"][index]}><FDecimalInput decimalPlaces={2} value={String(value[key])} onChange={(e: any) => setValue(v => ({ ...v, [key]: Number(e.target.value || 0) }))} /></Field>)}</div>

            <div className="mt-4 grid gap-1 sm:grid-cols-2">{([['show_logo', 'Exibir logo'], ['show_company_info', 'Dados da empresa'], ['show_page_number', 'Número da página'], ['show_printed_at', 'Data da impressão'], ['is_active', 'Modelo ativo']] as const).map(([key, label]) => <CheckOption key={key} checked={value[key]} label={label} onChange={() => setValue(v => ({ ...v, [key]: !v[key] }))} />)}</div>

            <div className="mt-4 border-t border-border pt-3">
              <h4 className="text-sm font-semibold">CPF nas assinaturas</h4>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                <CheckOption checked={value.layout.show_customer_signature_cpf !== false} label="Exibir CPF do cliente na assinatura" onChange={() => setValue(v => ({ ...v, layout: { ...v.layout, show_customer_signature_cpf: v.layout.show_customer_signature_cpf === false } }))} />
                <CheckOption checked={value.layout.show_employee_signature_cpf === true} label="Exibir CPF do funcionário na assinatura" onChange={() => setValue(v => ({ ...v, layout: { ...v.layout, show_employee_signature_cpf: v.layout.show_employee_signature_cpf !== true } }))} />
              </div>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Texto do cabeçalho"><input className={INPUT} value={value.header_text} onChange={e => setValue(v => ({ ...v, header_text: e.target.value }))} /></Field><Field label="Texto do rodapé"><input className={INPUT} value={value.footer_text} onChange={e => setValue(v => ({ ...v, footer_text: e.target.value }))} /></Field></div>
          </AdminCardContent>
        </AdminCard>

        <AdminCard>
          <AdminCardHeader>
            <div className="flex items-center gap-2"><FileSignature size={18} className="text-[#0057e7]" /><div><h3 className="font-black text-[#0d1b2e]">Assinatura online</h3><p className="mt-1 text-xs text-[#5a6a82]">Defina se este modelo poderá gerar um link seguro para assinatura eletrônica.</p></div></div>
          </AdminCardHeader>
          <AdminCardContent className="space-y-4">
            <CheckOption
              checked={value.allow_online_signature}
              label="Permitir assinatura online"
              onChange={() => setSignatureConfig({ allow_online_signature: !value.allow_online_signature })}
            />

            {value.allow_online_signature && <div className="space-y-4 rounded-xl border border-[#0057e7]/15 bg-[#f7faff] p-4">
              <div className="grid gap-1 sm:grid-cols-2">
                <CheckOption
                  checked={value.require_external_signature}
                  label="Exigir assinatura do cliente / responsável"
                  onChange={() => setSignatureConfig({ require_external_signature: !value.require_external_signature })}
                />
                <CheckOption
                  checked={value.require_employee_signature}
                  label="Exigir assinatura do funcionário"
                  onChange={() => setSignatureConfig({
                    require_employee_signature: !value.require_employee_signature,
                    employee_signature_source: value.require_employee_signature ? null : (value.employee_signature_source || "responsible"),
                  })}
                />
              </div>

              {value.require_employee_signature && <Field label="Origem da assinatura do funcionário">
                <AdminSelect
                  value={value.employee_signature_source || ""}
                  onValueChange={employee_signature_source => setSignatureConfig({ employee_signature_source: employee_signature_source as EmployeeSignatureSource })}
                  ariaLabel="Origem da assinatura do funcionário"
                  options={[
                    { value: "responsible", label: "Responsável da OS" },
                    { value: "technician", label: "Técnico" },
                    { value: "completed_by", label: "Quem concluiu a OS" },
                    { value: "manual", label: "Selecionar manualmente" },
                  ]}
                />
              </Field>}

              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Validade do link">
                  <AdminSelect
                    value={ttlPreset}
                    onValueChange={preset => {
                      setSignatureConfig({ signature_link_ttl_hours: preset === "custom" ? (TTL_PRESETS.has(value.signature_link_ttl_hours) ? 96 : value.signature_link_ttl_hours) : Number(preset) });
                    }}
                    ariaLabel="Validade do link de assinatura"
                    options={[
                      { value: "24", label: "24 horas" },
                      { value: "48", label: "48 horas" },
                      { value: "72", label: "72 horas" },
                      { value: "168", label: "7 dias" },
                      { value: "custom", label: "Personalizado" },
                    ]}
                  />
                </Field>
                {ttlPreset === "custom" && <Field label="Validade personalizada (horas)">
                  <FIntegerInput value={String(value.signature_link_ttl_hours)} onChange={(e: any) => setSignatureConfig({ signature_link_ttl_hours: Number(e.target.value || 0) })} />
                </Field>}
              </div>

              <p className="text-xs leading-5 text-[#5a6a82]">Os campos de assinatura exigidos por este fluxo permanecem selecionados no documento e não podem ser removidos enquanto forem obrigatórios.</p>
            </div>}
          </AdminCardContent>
        </AdminCard>

        <AdminCard>
          <AdminCardContent>
            <h3 className="font-black text-[#0d1b2e]">Aparência da impressão</h3>
            <p className="mt-1 text-xs text-[#5a6a82]">Estas configurações são aplicadas igualmente na pré-visualização e no documento impresso.</p>
            {value.document_type==="ORCAMENTO" && <p className="mt-2 text-xs text-[#5a6a82]">Na seção Orçamento, com 2 colunas: Descrição do problema e Diagnóstico ficam lado a lado; abaixo, Solução proposta e Validade da proposta. É possível escolher 3 colunas para os campos comuns. Produtos e serviços, totais e total final mantêm seus layouts próprios.</p>}
            <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Field label="Fonte"><AdminSelect value={value.layout.font_family} onValueChange={font_family => setValue(v => ({ ...v, layout: { ...v.layout, font_family: font_family as typeof v.layout.font_family } }))} ariaLabel="Fonte" options={[{ value: "Arial", label: "Arial" }, { value: "Inter", label: "Inter" }, { value: "Times New Roman", label: "Times New Roman" }, { value: "Courier New", label: "Courier New" }]} /></Field>
              <Field label="Estilo das informações"><AdminSelect value={value.layout.section_style} onValueChange={section_style => setValue(v => ({ ...v, layout: { ...v.layout, section_style: section_style as typeof v.layout.section_style } }))} ariaLabel="Estilo das informações" options={[{ value: "lines", label: "Linhas" }, { value: "boxed", label: "Blocos" }, { value: "table", label: "Tabela" }]} /></Field>
              <Field label="Texto (pt)"><FIntegerInput value={String(value.layout.body_font_size)} onChange={(e: any) => setValue(v => ({ ...v, layout: { ...v.layout, body_font_size: Number(e.target.value || 0) } }))} /></Field>
              <Field label="Rótulos (pt)"><FIntegerInput value={String(value.layout.label_font_size)} onChange={(e: any) => setValue(v => ({ ...v, layout: { ...v.layout, label_font_size: Number(e.target.value || 0) } }))} /></Field>
              <Field label="Título das seções (pt)"><FIntegerInput value={String(value.layout.section_title_font_size)} onChange={(e: any) => setValue(v => ({ ...v, layout: { ...v.layout, section_title_font_size: Number(e.target.value || 0) } }))} /></Field>
              <Field label="Altura da linha"><FDecimalInput value={String(value.layout.line_height)} decimalPlaces={1} onChange={(e: any) => setValue(v => ({ ...v, layout: { ...v.layout, line_height: Number(e.target.value || 0) } }))} /></Field>
              <Field label="Espaço entre seções (px)"><FIntegerInput value={String(value.layout.section_spacing)} onChange={(e: any) => setValue(v => ({ ...v, layout: { ...v.layout, section_spacing: Number(e.target.value || 0) } }))} /></Field>
              <Field label="Espaço entre campos (px)"><FIntegerInput value={String(value.layout.field_spacing)} onChange={(e: any) => setValue(v => ({ ...v, layout: { ...v.layout, field_spacing: Number(e.target.value || 0) } }))} /></Field>
            </div>
            <div className="mt-4 grid gap-1 sm:grid-cols-2"><CheckOption checked={value.layout.show_section_borders} label="Exibir bordas das seções" onChange={() => setValue(v => ({ ...v, layout: { ...v.layout, show_section_borders: !v.layout.show_section_borders } }))} /><CheckOption checked={value.layout.show_field_borders} label="Exibir bordas nos campos" onChange={() => setValue(v => ({ ...v, layout: { ...v.layout, show_field_borders: !v.layout.show_field_borders } }))} /></div>
          </AdminCardContent>
        </AdminCard>

        <AdminCard>
          <AdminCardHeader>
            <div><h3 className="font-black text-[#0d1b2e]">Campos</h3><p className="mt-1 text-xs text-[#5a6a82]">Selecione os campos em ordem alfabética. Equipamento reúne automaticamente os dados e campos extras do tipo; a exibição do CPF nas assinaturas é definida na configuração do modelo.</p></div>
            <span className="rounded-full bg-[#edf3ff] px-2.5 py-1 text-xs font-bold text-[#0057e7]">{selectedCount} selecionados</span>
          </AdminCardHeader>
          <div className="divide-y divide-[#0d1b2e]/7">{alphabeticalSections.filter(section=>section.key!=="quote_service_photos"||value.document_type==="ORCAMENTO").map(section => {
            const open = expanded.has(section.key);
            const count = section.fields.filter(field => value.selectedFields.has(field.key)).length;
            const allSelected = count === section.fields.length;
            const partiallySelected = count > 0 && !allSelected;
            return <div key={section.key}>
              <div className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <Checkbox
                  checked={partiallySelected ? "indeterminate" : allSelected}
                  onCheckedChange={() => toggleSection(section.key)}
                  aria-label={`Selecionar todos os campos de ${section.label}`}
                />
                <button type="button" onClick={() => setExpanded(current => { const next = new Set(current); next.has(section.key) ? next.delete(section.key) : next.add(section.key); return next; })} className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left">
                  <span className="min-w-0"><span className="font-bold text-[#0d1b2e]">{section.label}</span><span className="ml-2 text-xs text-[#7a889c]">{count}/{section.fields.length}</span></span>
                  {open ? <ChevronDown size={16} className="shrink-0 text-[#5a6a82]" /> : <ChevronRight size={16} className="shrink-0 text-[#5a6a82]" />}
                </button>
                {!["quote_items","quote_service_photos","signatures","used_parts","checklists"].includes(section.key) && <div className="w-[108px] shrink-0">
                  <AdminSelect
                    ariaLabel={`Colunas em ${section.label}`}
                    value={String(value.layout.section_columns?.[section.key] ?? Math.max(2,section.defaultColumns))}
                    onValueChange={columns=>setValue(current=>({
                      ...current,
                      layout:{
                        ...current.layout,
                        section_columns:{
                          ...(current.layout.section_columns||{}),
                          [section.key]:columns==="3"?3:2,
                        },
                      },
                    }))}
                    options={[{value:"2",label:"2 colunas"},{value:"3",label:"3 colunas"}]}
                    className="h-8 !min-h-8 text-xs"
                  />
                </div>}
              </div>
              {open && <div className="grid gap-x-6 gap-y-1 border-t border-[#0d1b2e]/5 bg-[#f8fafc] px-5 py-3 md:grid-cols-2">{[...section.fields].sort((a,b)=> section.key==="quote" ?
              (a.key==="quote.problem_description" ? -1 : b.key==="quote.problem_description" ? 1 : a.label.localeCompare(b.label,"pt-BR",{sensitivity:"base"}))
              : a.label.localeCompare(b.label,"pt-BR",{sensitivity:"base"})).map(field => <CheckOption key={field.key} checked={value.selectedFields.has(field.key)} label={field.label} disabled={isRequiredSignatureField(value, field.key)} onChange={() => toggleField(field.key)} />)}</div>}
            </div>;
          })}</div>
        </AdminCard>
      </div>

      <aside className="space-y-4 2xl:sticky 2xl:top-4 2xl:self-start">
        <AdminCard>
          <AdminCardHeader>
            <div className="flex items-center gap-2"><Eye size={18} className="text-[#0057e7]" /><div><h3 className="font-black text-[#0d1b2e]">Pré-visualização</h3><p className="text-xs text-[#5a6a82]">Atualizada enquanto você configura.</p></div></div>
            <span className="rounded-full bg-[#edf3ff] px-2.5 py-1 text-xs font-bold text-[#0057e7]">{selectedCount} campos</span>
          </AdminCardHeader>
          <div className="max-h-[calc(100vh-15rem)] overflow-auto bg-slate-100 p-4"><PrintTemplatePreview template={value} compact /></div>
        </AdminCard>
        <AdminCard className="p-4 text-sm text-[#5a6a82]">
          <div className="flex flex-wrap gap-x-5 gap-y-1"><span><b className="text-[#0d1b2e]">{selectedSections.length}</b> seções</span><span><b className="text-[#0d1b2e]">{selectedCount}</b> campos</span><span>{value.paper_size} · {value.orientation === "portrait" ? "Retrato" : "Paisagem"}</span></div>
        </AdminCard>
      </aside>
    </div>

    <OperationActionFooter className="w-full flex-col-reverse gap-2 !rounded-none !border-x-0 border-t sm:mx-auto sm:w-1/2 sm:flex-row sm:justify-end sm:px-5">
      <BtnSecondary className="w-full sm:w-auto" onClick={onCancel} disabled={saving}>Cancelar</BtnSecondary>
      <BtnPrimary className="w-full sm:w-auto" onClick={() => { void save(); }} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>
    </OperationActionFooter>
  </div>;
}

function Field({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={cn("block", wide && "md:col-span-2")}><span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]">{label}</span>{children}</label>;
}

function CheckOption({ checked, label, onChange, disabled = false }: { checked: boolean; label: string; onChange: () => void; disabled?: boolean }) {
  return <label className={cn("flex min-h-9 items-center gap-2 rounded-md px-2 py-2 text-sm font-semibold text-[#0d1b2e]", disabled ? "cursor-not-allowed bg-[#f5f7fa] opacity-70" : "cursor-pointer hover:bg-[#eef3f8]")}>
    <Checkbox checked={checked} disabled={disabled} onCheckedChange={() => { if (!disabled) onChange(); }} />
    <span className="min-w-0 break-words">{label}</span>
  </label>;
}
