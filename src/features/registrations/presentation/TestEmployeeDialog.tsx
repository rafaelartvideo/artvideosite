import { useRef, useState } from "react";
import { FlaskConical } from "lucide-react";
import { AdminDialog, AdminButton } from "@/shared/ui/admin/AdminLayout";
import { AdminFieldLabel, AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { createTestEmployee, type TestEmployeeRole } from "@/features/access/infrastructure/user-access.repository";

export function TestEmployeeDialog({ organizationId, roles, onClose, onCreated }: {
 organizationId: string; roles: TestEmployeeRole[]; onClose: () => void; onCreated: (entityId: string) => void;
}) {
 const [name,setName]=useState("Recepção Teste");
 const [username,setUsername]=useState("");
 const [password,setPassword]=useState("");
 const [roleId,setRoleId]=useState(roles.find(r=>r.name.toLowerCase()==="recepcionista")?.id || roles[0]?.id || "");
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const lock=useRef(false);
 const valid=name.trim().length>=3&&name.trim().length<=80&&/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)&&password.length>=12&&password.length<=72&&roles.some(r=>r.id===roleId);
 const save=async()=>{
  if(!valid||lock.current)return;
  lock.current=true;setSaving(true);setError("");
  try{
   const {data,error:err}=await createTestEmployee({organizationId,name:name.trim(),username,password,roleId});
   if(err||!data?.success||!data?.entity_id)throw new Error(err?.message||"Não foi possível confirmar o cadastro.");
   setPassword("");onCreated(data.entity_id);
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível concluir.");}
  finally{lock.current=false;setSaving(false);}
 };
 return <AdminDialog open onClose={()=>{if(!saving)onClose();}} closable={!saving} minimizable={false}
 title="Novo funcionário de teste" className="max-w-lg"
 description="Crie um acesso fictício nesta empresa para homologação."
 footer={<><AdminButton variant="secondary" disabled={saving} onClick={onClose}>Cancelar</AdminButton><AdminButton loading={saving} disabled={!valid||saving} onClick={()=>void save()}>Criar funcionário</AdminButton></>}>
  <div className="space-y-4">
   <div className="flex gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground"><FlaskConical size={17} className="shrink-0 text-primary"/>Cadastro identificado como Teste, sem CPF, telefone ou WhatsApp. O perfil selecionado terá as permissões reais da empresa. Desative o acesso ao finalizar.</div>
   <div><AdminFieldLabel label="Nome" required/><input aria-label="Nome" className={INPUT} maxLength={80} value={name} disabled={saving} onChange={e=>setName(e.target.value)}/></div>
   <div><AdminFieldLabel label="Perfil" required/><AdminSelect ariaLabel="Perfil" value={roleId} disabled={saving} options={roles.map(r=>({value:r.id,label:r.name}))} onValueChange={setRoleId}/></div>
   <div><AdminFieldLabel label="Usuário" required/><input aria-label="Usuário" className={INPUT} autoComplete="off" maxLength={32} value={username} disabled={saving} onChange={e=>setUsername(e.target.value.toLowerCase().trim())}/></div>
   <div><AdminFieldLabel label="Senha provisória" required/><input aria-label="Senha provisória" type="password" autoComplete="new-password" className={INPUT} maxLength={72} disabled={saving} value={password} onChange={e=>setPassword(e.target.value)}/><p className="mt-1 text-xs text-muted-foreground">Mínimo de 12 caracteres.</p></div>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
 </AdminDialog>;
}
