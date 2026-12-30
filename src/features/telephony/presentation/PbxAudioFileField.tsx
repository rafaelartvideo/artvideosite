import { useEffect, useRef, useState } from "react";
import { AdminFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { AdminRecordingPlayer } from "@/shared/ui/admin/AdminRecordingPlayer";
import { InlineLoading } from "@/shared/ui/admin/AdminFeedback";
import { preparePbxPrompt } from "../application/pbx-prompt-audio";
import { formatDuration, maxSecondsFor } from "../domain/pbx-audio-catalog";

export type PreparedAudio = { blob: Blob; durationSeconds: number };

/** Converte o arquivo para o formato da telefonia no navegador e deixa ouvir antes de publicar. */
export function PbxAudioFileField({ category, disabled, label, onPrepared, onBusyChange }: {
  category: string; disabled?: boolean; label: string; onPrepared: (audio: PreparedAudio | null) => void; onBusyChange?: (busy: boolean) => void;
}) {
  const [prepared, setPrepared] = useState<(PreparedAudio & { url: string }) | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scope = useRef<AbortController | null>(null);
  const url = useRef("");
  const max = maxSecondsFor(category);
  function discard() {
    scope.current?.abort();
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = "";
    setPrepared(null);
    onPrepared(null);
  }
  useEffect(() => () => { scope.current?.abort(); if (url.current) URL.revokeObjectURL(url.current); }, []);
  async function choose(file: File | undefined, input: HTMLInputElement) {
    discard();
    setError("");
    if (!file) return;
    const controller = new AbortController();
    scope.current = controller;
    setBusy(true); onBusyChange?.(true);
    try {
      const audio = await preparePbxPrompt(file, controller.signal, max);
      if (controller.signal.aborted) return;
      url.current = URL.createObjectURL(audio.blob);
      setPrepared({ ...audio, url: url.current });
      onPrepared(audio);
    } catch (failure) {
      if (!controller.signal.aborted) { setError(failure instanceof Error ? failure.message : "Não foi possível ler o áudio."); input.value = ""; }
    } finally {
      if (!controller.signal.aborted) { setBusy(false); onBusyChange?.(false); }
    }
  }
  return <div className="space-y-2">
    <AdminFieldLabel label={label} />
    <input type="file" accept="audio/*" aria-label={label} disabled={disabled || busy} className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border file:border-border file:bg-card file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-foreground"
      onChange={event => void choose(event.target.files?.[0], event.target)} />
    <p className="text-[11px] text-muted-foreground">Até {formatDuration(max)}. O arquivo é convertido para o formato da telefonia.</p>
    {busy && <InlineLoading text="Convertendo áudio..." />}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {prepared && <AdminRecordingPlayer src={prepared.url} durationSeconds={prepared.durationSeconds} />}
  </div>;
}
