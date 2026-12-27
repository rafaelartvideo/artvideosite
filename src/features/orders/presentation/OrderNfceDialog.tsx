import { useRef, useState } from "react";
import { Copy, ExternalLink, Paperclip, X } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { formatAccessKey, type FiscalScan } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";
import { nfceConsultUrl } from "../domain/nfce-portals";

export type NfceScan = Extract<FiscalScan, { ok: true }>;
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const ACCEPTED = /^(application\/pdf|application\/xml|text\/xml|image\/(jpeg|png|webp))$/;

function formatCnpj(value: string) {
  const clean = String(value || "").replace(/[^0-9A-Z]/gi, "").toUpperCase();
  return clean.length === 14 ? clean.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5") : value;
}

/**
 * NFC-e (modelo 65) não tem recuperação automática: o CRM não chama o Meu DANFE, abre o portal oficial da UF
 * (ou a URL oficial lida no QR Code) e aceita o anexo manual do PDF, XML ou imagem.
 */
export function OrderNfceDialog({
  open, scan, files, onClose, onXmlText, onAddFiles, onRemoveFile, onContinue,
}: {
  open: boolean;
  scan: NfceScan | null;
  files: File[];
  onClose: () => void;
  onXmlText: (xml: string) => void | Promise<void>;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onContinue: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!scan) return null;
  const target = nfceConsultUrl(scan);
  const pendingPortal = target.portal?.scope === "pending";

  const copyKey = () => {
    void navigator.clipboard?.writeText(scan.key)
      .then(() => notifyAdmin("Chave de acesso copiada.", "success"))
      .catch(() => notifyAdmin("Não foi possível copiar. Selecione a chave e copie manualmente.", "error"));
  };

  const pick = async (list: FileList | null) => {
    setError("");
    const picked = Array.from(list || []);
    if (!picked.length) return;
    const accepted: File[] = [];
    let xmlText = "";
    setBusy(true);
    try {
      for (const file of picked) {
        const isXml = /\.xml$/i.test(file.name) || /xml/.test(file.type);
        const type = isXml ? "application/xml" : file.type || (/\.pdf$/i.test(file.name) ? "application/pdf" : "");
        if (!ACCEPTED.test(type)) { setError("Anexe PDF, XML ou imagem (JPG, PNG ou WebP)."); continue; }
        if (file.size > MAX_FILE_BYTES) { setError("O arquivo passa de 12 MB."); continue; }
        if (isXml) { xmlText = await file.text(); continue; }
        accepted.push(file);
      }
      if (accepted.length) onAddFiles(accepted);
      if (xmlText) await onXmlText(xmlText);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      title="Este documento é uma NFC-e"
      description="A recuperação automática ainda não está disponível."
      className="max-w-lg"
      footer={<div className="flex flex-wrap items-center justify-end gap-2">
        <AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>
        <AdminButton onClick={onContinue}>Continuar só com a chave{files.length ? " e anexos" : ""}</AdminButton>
      </div>}
    >
      <div className="space-y-4" data-invoice-nfce>
        <dl className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2">
            <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Chave de acesso</dt>
            <dd className="mt-0.5 break-all font-mono text-xs font-semibold">{formatAccessKey(scan.key)}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">UF do emitente</dt>
            <dd className="mt-0.5 font-semibold">{target.portal?.name || scan.uf}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">CNPJ do emitente</dt>
            <dd className="mt-0.5 font-semibold">{formatCnpj(scan.emitterCnpj)}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap gap-2">
          {target.url
            ? <AdminButton onClick={() => { window.open(target.url, "_blank", "noopener,noreferrer"); }}><ExternalLink size={15} /> Consultar na SEFAZ</AdminButton>
            : <span role="alert" className="text-xs text-destructive">Não há portal oficial cadastrado para esta UF.</span>}
          <AdminButton variant="secondary" onClick={copyKey}><Copy size={15} /> Copiar chave de acesso</AdminButton>
        </div>
        <p className="text-xs text-muted-foreground">
          {target.origin === "qrcode"
            ? "Abrimos o endereço oficial lido no QR Code da nota."
            : "Abrimos o portal oficial da Secretaria da Fazenda da UF do emitente. Cole a chave copiada na consulta."}
          {pendingPortal && " Este portal ainda não foi reconferido pela equipe; se não abrir, procure o site oficial da SEFAZ da UF."}
          {target.origin === "portal" && target.portal?.limitation && ` ${target.portal.limitation}`}
        </p>

        <div className="space-y-2 rounded-xl border border-border p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Anexar a nota (opcional)</p>
          <p className="text-xs text-muted-foreground">PDF, XML ou foto da nota. Com o XML, os dados da nota são lidos e o equipamento é sugerido como em uma NF-e.</p>
          <input ref={inputRef} type="file" multiple accept=".pdf,.xml,application/pdf,application/xml,text/xml,image/jpeg,image/png,image/webp" className="sr-only" id="nfce-attach" onChange={event => void pick(event.target.files)} />
          <AdminButton variant="secondary" loading={busy} onClick={() => inputRef.current?.click()}><Paperclip size={15} /> Anexar PDF, XML ou imagem</AdminButton>
          {error && <p role="alert" className="text-xs font-semibold text-destructive">{error}</p>}
          {files.length > 0 && <ul className="space-y-1">
            {files.map((file, index) => <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1 text-xs">
              <span className="min-w-0 truncate font-semibold">{file.name}</span>
              <AdminIconButton ariaLabel={`Remover ${file.name}`} title="Remover" onClick={() => onRemoveFile(index)}><X size={13} /></AdminIconButton>
            </li>)}
          </ul>}
        </div>
      </div>
    </AdminDialog>
  );
}
