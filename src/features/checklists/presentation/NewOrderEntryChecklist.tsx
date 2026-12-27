import { useEffect, useState } from "react";
import { Camera, ClipboardCheck, ImagePlus, X } from "lucide-react";
import { isVideoUploadFile, MAX_VIDEO_UPLOAD_BYTES } from "@/shared/application/upload-file-optimizer";
import { MAX_ORDER_VIDEOS, ORDER_VIDEO_ACCEPT } from "@/features/orders/domain/order-image";
import { FInput, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import {
  getNewOrderEntryChecklistDraft,
  loadNewOrderEntryChecklist,
  setNewOrderEntryChecklistDraft,
  subscribeNewOrderEntryChecklistContent,
  type EntryChecklistDraft,
} from "../application/new-order-entry-checklist";

export function NewOrderEntryChecklist({ equipmentTypeId }: { equipmentTypeId?: string | null }) {
  const [draft, setDraft] = useState<EntryChecklistDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [resolvedEquipmentTypeId, setResolvedEquipmentTypeId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => subscribeNewOrderEntryChecklistContent(() => {
    setDraft(getNewOrderEntryChecklistDraft());
  }), []);

  useEffect(() => {
    let cancelled = false;
    setDraft(null);
    setResolvedEquipmentTypeId(null);
    setNewOrderEntryChecklistDraft(null);
    if (!equipmentTypeId) return;

    setLoading(true);
    setError("");
    void loadNewOrderEntryChecklist(equipmentTypeId)
      .then(value => {
        if (!cancelled) {
          setDraft(value);
          setNewOrderEntryChecklistDraft(value);
        }
      })
      .catch(reason => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!cancelled) {
          setResolvedEquipmentTypeId(equipmentTypeId);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [equipmentTypeId]);

  const addMedia = (index: number, current: File[], file: File) => {
    if (isVideoUploadFile(file)) {
      if (file.size > MAX_VIDEO_UPLOAD_BYTES) { setError("O vídeo deve ter no máximo 50 MB."); return; }
      if (current.filter(isVideoUploadFile).length >= MAX_ORDER_VIDEOS) { setError(`Limite de ${MAX_ORDER_VIDEOS} vídeos por item.`); return; }
    }
    setError("");
    update(index, { photos: [...current, file] });
  };

  const update = (index: number, patch: Partial<EntryChecklistDraft["items"][number]>) => {
    setDraft(current => {
      if (!current) return current;
      const next = {
        ...current,
        items: current.items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
      };
      setNewOrderEntryChecklistDraft(next);
      return next;
    });
  };

  const pending = Boolean(equipmentTypeId && (loading || resolvedEquipmentTypeId !== equipmentTypeId));
  if (!equipmentTypeId || (!pending && !error && !draft)) return null;

  return (
    <div className="min-w-0 border-t border-border pt-4 sm:col-span-2">
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0057e7] text-white">
          <ClipboardCheck size={18} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-black text-[#0d1b2e]">Checklist de entrada</p>
          <p className="mt-0.5 text-xs leading-5 text-[#5a6a82]">Preencha a primeira etapa durante a abertura da OS.</p>
        </div>
      </div>

      {pending && <div className="min-h-40 rounded-xl border border-primary/15 bg-primary-soft"><LoadingState text="Carregando checklist de entrada..." /></div>}
      {!pending && error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700">{error}</div>}

      {!pending && draft && (
        <div className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-border bg-muted px-3 py-2.5">
            <strong className="text-xs font-black text-[#0057e7]">{draft.stageName}</strong>
            <span className="rounded-full bg-[#eaf2ff] px-2 py-0.5 text-[10px] font-black text-[#0057e7]">1ª ETAPA</span>
          </div>

          <div className="divide-y divide-[#0d1b2e]/8">
            {draft.items.map((item, index) => {
              const failure = (item.responseType === "conformity" && item.responseCode === "not_ok")
                || (item.responseType === "yes_no" && item.responseCode === "no");
              const showObservation = item.observationRequirement !== "none" || failure || Boolean(item.observation);
              const photoEnabled = item.photoRequirement !== "none";

              return (
                <div key={item.key} className="px-3 py-3 sm:px-4">
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#0d1b2e]">
                        {index + 1}. {item.title}
                        {item.required && <span className="ml-1 text-red-500">*</span>}
                      </p>

                      {["conformity", "yes_no", "confirmation"].includes(item.responseType) && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {options(item.responseType).map(option => (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => update(index, { responseCode: option.value })}
                              className={`h-9 rounded-lg border px-3 text-xs font-bold transition ${item.responseCode === option.value
                                ? "border-[#0057e7] bg-primary-soft text-[#0057e7]"
                                : "border-[#0d1b2e]/12 bg-white text-[#52647c] hover:border-[#0057e7]/35 hover:text-[#0057e7]"}`}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {item.responseType === "text" && (
                        <div className="mt-2">
                          <FTextarea
                            label="Resposta"
                            value={item.responseText}
                            onChange={(event: any) => update(index, { responseText: event.target.value })}
                          />
                        </div>
                      )}

                      {item.responseType === "number" && (
                        <div className="mt-2 max-w-xs">
                          <FInput
                            label="Valor"
                            inputMode="decimal"
                            value={item.responseNumber}
                            onChange={(event: any) => update(index, { responseNumber: event.target.value })}
                          />
                        </div>
                      )}

                      {item.description && (
                        <p className="mt-1.5 text-xs leading-5 text-[#6b7c93]">
                          <span className="font-bold text-[#52647c]">Orientação:</span> {item.description}
                        </p>
                      )}
                    </div>

                    {photoEnabled && (
                      <div className="flex items-center justify-end gap-2 self-center">
                        <label className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#0057e7]/25 bg-primary-soft/70 text-[#0057e7] transition hover:bg-primary-soft-strong sm:hidden" title="Tirar foto" aria-label="Tirar foto">
                          <Camera size={16} />
                          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) addMedia(index, item.photos, file); event.currentTarget.value = ""; }} />
                        </label>

                        <label className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#0057e7]/25 bg-white text-[#0057e7] transition hover:bg-primary-soft sm:w-auto sm:gap-1.5 sm:px-3" title="Selecionar imagem ou vídeo" aria-label="Selecionar imagem ou vídeo">
                          <ImagePlus size={16} />
                          <span className="hidden text-xs font-bold sm:inline">Imagem ou vídeo</span>
                          <input type="file" accept={`image/*,${ORDER_VIDEO_ACCEPT}`} className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) addMedia(index, item.photos, file); event.currentTarget.value = ""; }} />
                        </label>
                      </div>
                    )}
                  </div>

                  {item.photos.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {item.photos.map((file, photoIndex) => (
                        <LocalPhotoThumb
                          key={`${file.name}-${file.lastModified}-${photoIndex}`}
                          file={file}
                          onRemove={() => update(index, { photos: item.photos.filter((_, currentIndex) => currentIndex !== photoIndex) })}
                        />
                      ))}
                    </div>
                  )}

                  {showObservation && (
                    <div className="mt-3">
                      <FTextarea
                        label="Observação"
                        value={item.observation}
                        onChange={(event: any) => update(index, { observation: event.target.value })}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function LocalPhotoThumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="group relative h-16 w-16 overflow-hidden rounded-lg border border-border bg-muted">
      {src && (isVideoUploadFile(file)
        ? <video src={src} muted playsInline preload="metadata" aria-label={file.name || "Vídeo do checklist"} className="h-full w-full object-cover" />
        : <img src={src} alt={file.name || "Foto do checklist"} className="h-full w-full object-cover" />)}
      <button type="button" onClick={onRemove} className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white shadow-sm transition hover:bg-black" title="Remover foto" aria-label="Remover foto">
        <X size={12} />
      </button>
    </div>
  );
}

function options(type: string) {
  if (type === "conformity") return [{ value: "ok", label: "Conforme" }, { value: "not_ok", label: "Não conforme" }];
  if (type === "yes_no") return [{ value: "yes", label: "Sim" }, { value: "no", label: "Não" }];
  return [{ value: "confirmed", label: "Confirmar" }];
}
