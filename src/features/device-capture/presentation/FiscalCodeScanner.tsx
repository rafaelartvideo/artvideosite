import { useRef, useState } from "react";
import { Camera, CheckCircle2, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { readAccessKeysByOcr, readCodesFromPhoto } from "../application/fiscal-photo-reader";

/**
 * Leitura da nota fiscal por FOTO, como nas demais capturas do CRM: o usuário tira a foto, o aparelho procura o
 * QR Code ou o código de barras e, se não achar, lê o número da chave de acesso impresso. A foto não é enviada a
 * ninguém nem guardada. A digitação manual continua como alternativa.
 * `onRead` decide se a leitura serve: devolve { accepted:false, message } para tentar outra foto.
 */
export type FiscalScanVerdict = { accepted: boolean; message?: string };

const NOT_FOUND_MESSAGE = "Não consegui ler o QR Code, o código de barras nem o número da chave nesta foto. Tire outra foto mais de perto, com boa luz e a nota reta, ou digite a chave abaixo.";

export function FiscalCodeScanner({
  onRead,
  onClose,
  manualPlaceholder = "Digite ou cole a chave de acesso",
  cancelLabel = "Cancelar",
  doneLabel = "Fechar",
}: {
  onRead: (text: string) => FiscalScanVerdict | Promise<FiscalScanVerdict>;
  onClose: () => void;
  manualPlaceholder?: string;
  /** Vazio oculta o botão antes do sucesso (tela do celular: só se tira outra foto). */
  cancelLabel?: string;
  doneLabel?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "reading" | "success">("idle");
  const [stage, setStage] = useState("");
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");
  const [manualBusy, setManualBusy] = useState(false);

  const tryTexts = async (texts: string[]) => {
    let lastMessage = "";
    for (const text of texts) {
      const verdict = await onRead(text);
      if (verdict.accepted) return { accepted: true as const, message: verdict.message || "Leitura concluída." };
      lastMessage = verdict.message || lastMessage;
    }
    return { accepted: false as const, message: lastMessage };
  };

  const handlePhoto = async (file: File | undefined) => {
    if (!file || state === "reading") return;
    setState("reading");
    setMessage("");
    try {
      setStage("Procurando o QR Code ou o código de barras...");
      const codes = await readCodesFromPhoto(file);
      let verdict = codes.length ? await tryTexts(codes) : { accepted: false as const, message: "" };
      if (!verdict.accepted) {
        setStage("Lendo o número da chave de acesso...");
        const keys = await readAccessKeysByOcr(file);
        if (keys.length) verdict = await tryTexts(keys);
        else if (!verdict.message) verdict = { accepted: false, message: NOT_FOUND_MESSAGE };
      }
      if (verdict.accepted) { setState("success"); setMessage(verdict.message); }
      else { setState("idle"); setMessage(verdict.message || NOT_FOUND_MESSAGE); }
    } catch {
      setState("idle");
      setMessage("Não foi possível ler a foto. Tente novamente ou digite a chave abaixo.");
    } finally {
      setStage("");
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const submitManual = async () => {
    const text = manual.trim();
    if (!text || manualBusy) return;
    setManualBusy(true);
    try {
      const verdict = await onRead(text);
      if (verdict.accepted) { setState("success"); setMessage(verdict.message || "Leitura concluída."); }
      else setMessage(verdict.message || "Chave de acesso inválida.");
    } finally {
      setManualBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-fiscal-scanner={state}>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-label="Foto da nota fiscal" onChange={event => void handlePhoto(event.target.files?.[0])} />
      {state === "success" ? (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-4 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 size={22} className="shrink-0" /> {message}
        </div>
      ) : (
        <>
          <AdminButton className="w-full" disabled={state === "reading"} loading={state === "reading"} loadingText={stage || "Lendo a foto..."} onClick={() => inputRef.current?.click()}>
            <Camera size={16} /> Tirar foto da nota
          </AdminButton>
          <p className="text-xs text-muted-foreground">Fotografe o QR Code ou o código de barras da nota. Se não der para ler, o número da chave de acesso impresso também é reconhecido.</p>
          {message && <p role="alert" className="text-xs font-semibold text-amber-700 dark:text-amber-400">{message}</p>}
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <FInput
                value={manual}
                onChange={(event: any) => setManual(event.target.value)}
                onKeyDown={(event: any) => { if (event.key === "Enter") { event.preventDefault(); void submitManual(); } }}
                inputMode="text"
                autoComplete="off"
                aria-label="Chave de acesso digitada"
                placeholder={manualPlaceholder}
              />
            </div>
            <AdminButton variant="secondary" disabled={!manual.trim() || manualBusy} loading={manualBusy} onClick={() => void submitManual()}>Usar</AdminButton>
          </div>
        </>
      )}
      {(state === "success" || cancelLabel) && (
        <div className="flex justify-end">
          <AdminButton variant="secondary" onClick={onClose}><X size={15} /> {state === "success" ? doneLabel : cancelLabel}</AdminButton>
        </div>
      )}
    </div>
  );
}
