import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { Camera } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { findCard } from "../domain/comanda-flow.mjs";
import type { ComandaCard } from "../infrastructure/comandas.repository";
import { useComandas } from "./context";

/** Número digitado, leitor USB (digita e envia Enter) ou câmera lendo o QR do cartão. */
export function CardReader({ onCard, autoFocus = true, disabled = false }: { onCard: (card: ComandaCard) => void; autoFocus?: boolean; disabled?: boolean }) {
  const { board } = useComandas();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [camera, setCamera] = useState(false);

  const read = (text: string) => {
    const card = findCard(board.cards, text) as ComandaCard | null;
    if (!card) { setError("Comanda não encontrada."); return false; }
    setError("");
    setValue("");
    onCard(card);
    return true;
  };

  // Leitor USB "digita" rápido e termina com Enter. Depois de tocar num botão o foco sai do campo:
  // sem isto o cartão se perderia e o Enter apertaria o último botão de novo.
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (disabled) return;
    let buffer = "";
    let last = 0;
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.timeStamp - last > 100) buffer = "";
      last = event.timeStamp;
      if (event.key === "Enter") {
        if (!buffer) return;
        event.preventDefault();
        event.stopPropagation();
        readRef.current(buffer);
        buffer = "";
      } else if (event.key.length === 1) buffer += event.key;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [disabled]);

  return <div className="flex min-w-0 items-start gap-2">
    <div className="min-w-0 flex-1">
      <FInput
        id="comanda-leitor"
        disabled={disabled}
        label="Comanda"
        placeholder="Número ou leitura do cartão"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        error={error}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => { setValue(event.target.value); setError(""); }}
        submitAction={{ label: "Abrir", onClick: () => read(value) }}
      />
    </div>
    <AdminButton variant="secondary" className="mt-6" disabled={disabled} ariaLabel="Ler QR com a câmera" aria-label="Ler QR com a câmera" onClick={() => setCamera(true)}>
      <Camera size={18} aria-hidden="true" />
    </AdminButton>
    {camera && <CameraScanner onClose={() => setCamera(false)} onText={(text) => { setCamera(false); read(text); }} />}
  </div>;
}

function CameraScanner({ onClose, onText }: { onClose: () => void; onText: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    let controls: { stop: () => void } | null = null;
    const start = async () => {
      // O vídeo vive num portal: espera a janela montar antes de ligar a câmera.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (stopped || !videoRef.current) return;
      const next = await new BrowserMultiFormatReader().decodeFromConstraints(
        { audio: false, video: { facingMode: { ideal: "environment" } } },
        videoRef.current,
        (result, _error, active) => {
          const text = result?.getText().trim();
          if (!text || stopped) return;
          stopped = true;
          active.stop();
          onTextRef.current(text);
        },
      );
      if (stopped) next.stop();
      else controls = next;
    };
    start().catch(() => setError("Não foi possível abrir a câmera. Digite o número do cartão."));
    return () => { stopped = true; controls?.stop(); };
  }, []);

  return <AdminDialog open onClose={onClose} title="Ler QR da comanda" minimizable={false} coverShell>
    {error
      ? <p className="text-sm font-semibold text-red-600 dark:text-red-400" role="alert">{error}</p>
      : <video ref={videoRef} className="aspect-square w-full rounded-lg bg-black object-cover" muted playsInline />}
  </AdminDialog>;
}
