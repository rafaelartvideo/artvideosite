import { ChevronRight } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { INITIAL_SETUP_STEPS } from "../domain/initial-setup";

/**
 * Assistente de configuração inicial dos Atendimentos: aparece na frente da tela enquanto a empresa
 * não tem nenhuma conexão de WhatsApp. "Conectar" abre as configurações do canal; "Fazer depois" volta
 * para Ferramentas. Fica em espera (`settingsOpen`) enquanto uma tela de configuração está aberta por cima.
 */
export function WhatsAppInitialSetupAssistant({ settingsOpen, onStart, onDismiss }: {
  settingsOpen: boolean; onStart: () => void; onDismiss: () => void;
}) {
  if (settingsOpen) return null;
  return <AdminDialog open onClose={onDismiss} minimizable={false} title="Configuração inicial dos Atendimentos"
    description="Conecte o WhatsApp da empresa para começar a receber e enviar mensagens."
    className="!w-[calc(100vw-1.5rem)] !max-w-[560px]"
    footer={<div className="flex flex-wrap justify-end gap-2">
      <AdminButton variant="secondary" onClick={onDismiss}>Fazer depois e voltar</AdminButton>
      <AdminButton onClick={onStart}>Iniciar <ChevronRight size={14} /></AdminButton>
    </div>}>
    <div className="space-y-4">
      <p className="text-sm leading-6 text-muted-foreground">O assistente leva você pelo essencial, na ordem certa. Só a conexão é obrigatória; o resto pode ser feito depois nas configurações.</p>
      <ol className="divide-y divide-border rounded-xl border border-border" aria-label="Etapas da configuração inicial">
        {INITIAL_SETUP_STEPS.map((step, index) => <li key={step.id} className="flex items-center gap-3 p-3 sm:px-4">
          <span className={"flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold " + (index === 0 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")} aria-hidden="true">{index + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">{step.title}
              <span className="ml-2 align-middle text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{step.required ? "Obrigatória" : "Opcional"}</span>
            </p>
            <p className="text-xs leading-5 text-muted-foreground">{step.summary}</p>
          </div>
        </li>)}
      </ol>
    </div>
  </AdminDialog>;
}
