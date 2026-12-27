import { Plus, Trash2 } from "lucide-react";
import { AdminFieldLabel, AdminSelect, FInput } from "@/shared/ui/admin/AdminFormControls";
import { AdminIconButton, Section } from "@/shared/ui/admin/AdminLayout";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import type { CustomField } from "../domain/order-rules";

const types = [{value:"text",label:"Texto"},{value:"number",label:"Número"},{value:"date",label:"Data"},{value:"select",label:"Seleção"},{value:"checkbox",label:"Checkbox"},{value:"file",label:"Arquivo"}];
const modes = [{value:"required",label:"Obrigatório"},{value:"optional",label:"Opcional"},{value:"hidden",label:"Oculto"}];
const stages = [{value:"create",label:"Criar OS"},{value:"start",label:"Iniciar serviço"},{value:"finish",label:"Concluir OS"}];

export function OrderCustomFieldsEditor({fields,onChange,disabled}: {
  fields: CustomField[];
  onChange: (fields: CustomField[]) => void;
  disabled: boolean;
}) {
  const change = (index: number, patch: Partial<CustomField>) =>
    onChange(fields.map((field, i) => i === index ? { ...field, ...patch } : field));
  return <Section title={<span className="inline-flex items-center gap-1">Campos extras<CrmHelp label="Campos extras">Até 30 campos por regra. Arquivos podem ser exigidos ao iniciar ou concluir a OS.</CrmHelp></span>}
    actions={<AdminIconButton disabled={disabled || fields.length >= 30} ariaLabel="Adicionar campo extra" title="Adicionar campo" onClick={() => onChange([...fields,{key:"campo_"+crypto.randomUUID().slice(0,8),label:"Novo campo",type:"text",mode:"optional",stage:"create"}])}><Plus size={17}/></AdminIconButton>}
    emptyMessage={!fields.length?"Nenhum campo extra cadastrado.":undefined}>
    <div className="space-y-3">
      {fields.map((field,i)=><div key={field.key} className="space-y-3 rounded-lg border border-border p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1"><FInput label="Nome do campo" disabled={disabled} maxLength={80} aria-label="Nome do campo" value={field.label} onChange={event=>change(i,{label:event.target.value})}/></div>
          <div className="pt-5"><AdminIconButton disabled={disabled} ariaLabel={"Excluir campo "+field.label} title="Excluir campo" variant="danger" onClick={()=>onChange(fields.filter((_,index)=>index!==i))}><Trash2 size={16}/></AdminIconButton></div>
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <div className="min-w-0"><AdminFieldLabel label="Tipo"/><AdminSelect ariaLabel="Tipo" disabled={disabled} value={field.type} options={types} onValueChange={value=>change(i,{type:value as CustomField["type"],stage:value==="file"&&field.stage==="create"?"start":field.stage})}/></div>
          <div className="min-w-0"><AdminFieldLabel label="Exigência"/><AdminSelect ariaLabel="Exigência" disabled={disabled} value={field.mode} options={modes} onValueChange={value=>change(i,{mode:value as CustomField["mode"]})}/></div>
          <div className="min-w-0"><AdminFieldLabel label="Etapa"/><AdminSelect ariaLabel="Etapa" disabled={disabled} value={field.stage} options={field.type==="file"?stages.slice(1):stages} onValueChange={value=>change(i,{stage:value as CustomField["stage"]})}/></div>
        </div>
        {field.type==="select"&&<FInput label="Opções (separadas por vírgula)" disabled={disabled} placeholder="Opção 1, Opção 2" value={(field.options||[]).join(", ")} onChange={event=>change(i,{options:event.target.value.split(",").map((option:string)=>option.trim()).filter(Boolean).slice(0,30)})}/>}
      </div>)}
    </div>
  </Section>;
}
