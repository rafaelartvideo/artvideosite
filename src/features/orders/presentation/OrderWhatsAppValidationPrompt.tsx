import { AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";

export function OrderWhatsAppValidationPrompt({ mode, onGoToNumber, onCreate, onClose }: {
  mode: "validate" | "unavailable" | null;
  onGoToNumber: () => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  return <AdminDialog
    open={mode !== null}
    onClose={onClose}
    title="Número não validado"
    className="w-[calc(100vw-1.5rem)] max-w-md"
    footer={<>
      <BtnSecondary onClick={onGoToNumber}>{mode === "unavailable" ? "Voltar" : "Não, validar"}</BtnSecondary>
      <BtnPrimary onClick={onCreate}>Sim, criar OS</BtnPrimary>
    </>}
  >
    <p className="text-sm text-foreground">Deseja criar a ordem de serviço sem validar o número de WhatsApp do cliente?</p>
    {mode === "unavailable" && <p role="status" className="mt-2 text-xs text-muted-foreground">O WhatsApp da empresa está desconectado: o envio do código está indisponível no momento.</p>}
  </AdminDialog>;
}
