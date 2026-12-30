import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { AdminRecordingPlayer } from "@/shared/ui/admin/AdminRecordingPlayer";
import { catalogAudioUrl } from "../application/pbx-audio-catalog";

/** Ouve um áudio do catálogo com o player padrão do CRM; o endereço temporário só é pedido no clique. */
export function PbxCatalogPlayer({ sha256, durationSeconds, label = "Ouvir" }: { sha256: string; durationSeconds: number; label?: string }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setUrl(""); setError(""); }, [sha256]);
  async function listen() {
    setError("");
    const signed = await catalogAudioUrl(sha256);
    if (signed) setUrl(signed); else setError("Áudio indisponível para reprodução.");
  }
  if (url) return <div className="w-full min-w-0"><AdminRecordingPlayer src={url} durationSeconds={durationSeconds} playOnLoad onError={() => setError("Não foi possível reproduzir o áudio.")} />
    {error && <p role="status" className="mt-1 text-xs text-muted-foreground">{error}</p>}</div>;
  return <div className="space-y-1"><AdminButton variant="secondary" size="sm" type="button" onClick={listen}><Play size={15} /> {label}</AdminButton>
    {error && <p role="status" className="text-xs text-muted-foreground">{error}</p>}</div>;
}
