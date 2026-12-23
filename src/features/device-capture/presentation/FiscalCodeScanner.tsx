import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, ScanLine, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";

/**
 * Leitor ao vivo de QR Code e código de barras da nota fiscal, pela câmera do próprio aparelho.
 * Usa a câmera traseira quando existe, lê QR Code (NFC-e) e Code 128 (DANFE) na mesma imagem, encerra a câmera
 * assim que uma leitura é aceita e sempre oferece a digitação manual como alternativa.
 * `onRead` decide se a leitura serve: devolve { accepted:false, message } para continuar procurando.
 */
export type FiscalScanVerdict = { accepted: boolean; message?: string };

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
  /** Rótulos do botão final: na tela do celular ele reinicia a leitura em vez de fechar. */
  cancelLabel?: string;
  doneLabel?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const handlingRef = useRef(false);
  const lastRejectedRef = useRef({ text: "", at: 0 });
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const [state, setState] = useState<"starting" | "scanning" | "success" | "unavailable">("starting");
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");
  const [manualBusy, setManualBusy] = useState(false);

  const stopCamera = () => {
    controlsRef.current?.stop();
    controlsRef.current = null;
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("camera_unsupported");
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (cancelled) return;
        const reader = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 120 });
        const controls = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: "environment" } } },
          videoRef.current!,
          async (result, _error, callbackControls) => {
            if (!result || handlingRef.current || cancelled) return;
            const text = result.getText().trim();
            if (!text) return;
            const previous = lastRejectedRef.current;
            if (previous.text === text && Date.now() - previous.at < 2500) return;
            handlingRef.current = true;
            try {
              const verdict = await onReadRef.current(text);
              if (cancelled) return;
              if (verdict.accepted) {
                callbackControls.stop();
                controlsRef.current = null;
                setState("success");
                setMessage(verdict.message || "Leitura concluída.");
              } else {
                lastRejectedRef.current = { text, at: Date.now() };
                setMessage(verdict.message || "Esse código não é de uma nota fiscal.");
              }
            } finally {
              handlingRef.current = false;
            }
          },
        );
        if (cancelled) { controls.stop(); return; }
        controlsRef.current = controls;
        setState("scanning");
      } catch (error) {
        if (cancelled) return;
        stopCamera();
        const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
        setState("unavailable");
        setMessage(denied
          ? "A câmera foi bloqueada. Libere o acesso à câmera no navegador ou digite a chave abaixo."
          : "Não foi possível abrir a câmera neste aparelho. Digite ou cole a chave de acesso abaixo.");
      }
    })();
    return () => { cancelled = true; stopCamera(); };
  }, []);

  const submitManual = async () => {
    const text = manual.trim();
    if (!text || manualBusy) return;
    setManualBusy(true);
    try {
      const verdict = await onRead(text);
      if (verdict.accepted) {
        stopCamera();
        setState("success");
        setMessage(verdict.message || "Leitura concluída.");
      } else {
        setMessage(verdict.message || "Chave de acesso inválida.");
      }
    } finally {
      setManualBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-fiscal-scanner={state}>
      {state !== "unavailable" && state !== "success" && (
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={videoRef} muted playsInline className="aspect-[4/3] w-full object-cover" aria-label="Câmera para ler a nota fiscal" />
          <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.28)]" />
          {state === "starting" && <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-white"><Loader2 className="animate-spin" size={26} /></div>}
        </div>
      )}
      {state === "success" && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-4 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 size={22} className="shrink-0" /> {message}
        </div>
      )}
      {state === "scanning" && <p className="flex items-center gap-2 text-xs text-muted-foreground"><ScanLine size={14} /> Aponte para o QR Code ou para o código de barras da nota fiscal.</p>}
      {message && state !== "success" && <p role={state === "unavailable" ? "alert" : "status"} className="text-xs font-semibold text-amber-700 dark:text-amber-400">{message}</p>}
      {state !== "success" && (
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
      )}
      <div className="flex justify-end">
        <AdminButton variant="secondary" onClick={() => { stopCamera(); onClose(); }}><X size={15} /> {state === "success" ? doneLabel : cancelLabel}</AdminButton>
      </div>
    </div>
  );
}
