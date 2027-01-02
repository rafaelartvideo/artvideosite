import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle2, Clock3, Hash, Loader2, RefreshCw, Smartphone, Wifi, WifiOff } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { AdminUseMobileButton } from "@/shared/ui/admin/AdminUseMobileButton";
import {
  subscribeMobileSessionRealtime,
  type MobileSessionRealtimeRow,
} from "@/features/device-capture/infrastructure/mobile-session-realtime";
import {
  applyDeviceEntryChecklistAnswer,
  applyDeviceEntryChecklistPhoto,
  getNewOrderEntryChecklistDraft,
  subscribeNewOrderEntryChecklistDraft,
} from "@/features/checklists/application/new-order-entry-checklist";
import {
  bindDeviceCaptureChecklist,
  closeDeviceCaptureSession,
  createDeviceCaptureSession,
  syncProductCapturePhotos,
  pollDeviceCaptureSession,
  pollDeviceChecklistEvents,
  finishQuoteCapturePhotoRemoval,
  acknowledgeCapturePhoto,
  finishCapturePhotoRemoval,
  type DeviceCapturePhotoKind,
  type QuoteCaptureTarget,
  type DeviceCaptureSession,
} from "../infrastructure/device-capture.gateway";

function formatPairingCode(code: string) {
  const digits = code.replace(/\D/g, "").slice(0, 8);
  return digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;
}

async function signedUrlToFile(signedUrl: string, fileName: string, mimeType: string, fallbackId: number) {
  const response = await fetch(signedUrl);
  if (!response.ok) throw new Error("Não foi possível baixar a foto recebida.");
  const blob = await response.blob();
  return new File([blob], fileName || `foto-${fallbackId}.jpg`, {
    type: mimeType || blob.type || "image/jpeg",
    lastModified: Date.now(),
  });
}

// A capture belongs to the editor draft, not to its transient modal/button.
export function createDeviceCaptureOwner() {
  const listeners = new Set<() => void>();
  const sessionRef = { current: null as DeviceCaptureSession | null };
  return {
    sessionRef,
    disposed: false,
    creating: false,
    lastEventIdRef: { current: 0 },
    lastChecklistEventIdRef: { current: 0 },
    draftPhotosRef: { current: new Map<number,{file:File;kind:DeviceCapturePhotoKind;acknowledged:boolean}>() },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSession: () => sessionRef.current,
    setSession: (next: DeviceCaptureSession | null) => {
      sessionRef.current = next;
      listeners.forEach(listener => listener());
    },
  };
}
export type DeviceCaptureOwner = ReturnType<typeof createDeviceCaptureOwner>;
export function disposeDeviceCaptureOwner(owner: DeviceCaptureOwner) {
  owner.disposed = true;
  const current = owner.sessionRef.current;
  owner.setSession(null);
  if (current) void closeDeviceCaptureSession(current.id, current.token).catch(() => undefined);
}

export function DeviceCaptureBridge({
  disabled = false,
  context = "order",
  equipmentTypeId,
  standalonePhotos = false,
  onSerial,
  onPhoto,
  productPhotoCount,
  productHasCover,
  quoteTargets = [],
  quoteOrderId,
  onRemoveQuotePhoto,
  onRemoveCapturedPhoto,
  isCapturedPhotoPresent,
  onBeforeStart,
  captureOwner,
  buttonClassName,
}: {
  disabled?: boolean;
  context?: "order" | "product" | "registration" | "quote" | "invoice" | "customer_request" | "whatsapp";
  equipmentTypeId?: string | null;
  standalonePhotos?: boolean;
  onSerial: (serial: string) => void;
  onPhoto: (file: File, kind: DeviceCapturePhotoKind, quoteItemId?:string,captureEventId?:number) => void | Promise<void>;
  productPhotoCount?: number;
  productHasCover?: boolean;
  quoteTargets?:QuoteCaptureTarget[];
  quoteOrderId?:string;
  onRemoveQuotePhoto?:(photoId:string,itemId:string)=>Promise<void>;
  onRemoveCapturedPhoto?:(file:File,kind:DeviceCapturePhotoKind,eventId:number)=>void|Promise<void>;
  isCapturedPhotoPresent?:(file:File,kind:DeviceCapturePhotoKind,eventId:number)=>boolean;
  onBeforeStart?:()=>Promise<void>;
  captureOwner?: DeviceCaptureOwner;
  buttonClassName?: string;
}) {
  const { activeOrganizationId } = useAuth();
  const [open, setOpen] = useState(false);
  const localOwner = useMemo(createDeviceCaptureOwner, [activeOrganizationId, context, quoteOrderId]);
  const owner = captureOwner || localOwner;
  const session = useSyncExternalStore(owner.subscribe, owner.getSession, owner.getSession);
  const setSession = owner.setSession;
  const [creating, setCreating] = useState(false);
  const [ending, setEnding] = useState(false);
  const [connected, setConnected] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const [receivedPhotos, setReceivedPhotos] = useState(0);
  const [receivedChecklistChanges, setReceivedChecklistChanges] = useState(0);
  const [lastSerial, setLastSerial] = useState("");
  const { lastEventIdRef, lastChecklistEventIdRef, sessionRef, draftPhotosRef } = owner;
  const pollingRef = useRef(false);
  const refreshQueuedRef = useRef(false);
  const errorRef = useRef("");
  const onSerialRef = useRef(onSerial);
  const onPhotoRef = useRef(onPhoto);
  const onRemoveQuotePhotoRef=useRef(onRemoveQuotePhoto);
  onRemoveQuotePhotoRef.current=onRemoveQuotePhoto;
  const removeCapturedRef=useRef(onRemoveCapturedPhoto);
  const presentCapturedRef=useRef(isCapturedPhotoPresent);
  const disabledRef=useRef(disabled);
  removeCapturedRef.current=onRemoveCapturedPhoto;
  presentCapturedRef.current=isCapturedPhotoPresent;
  disabledRef.current=disabled;
  const photoSyncQueueRef = useRef<Promise<void>>(Promise.resolve());

  errorRef.current = error;
  onSerialRef.current = onSerial;
  onPhotoRef.current = onPhoto;

  const resetCounters = () => {
    draftPhotosRef.current.clear();
    setReceivedPhotos(0);
    setReceivedChecklistChanges(0);
    setLastSerial("");
    lastEventIdRef.current = 0;
    lastChecklistEventIdRef.current = 0;
  };

  const currentEquipmentTypeId = () => context === "product" || context === "invoice" || standalonePhotos ? null : equipmentTypeId || getNewOrderEntryChecklistDraft()?.equipmentTypeId || null;

  const startSession = useCallback(async () => {
    if (!activeOrganizationId || disabled || creating || owner.creating || owner.disposed) return;
    owner.creating = true;
    setCreating(true);
    setError("");
    setExpired(false);
    setConnected(false);
    resetCounters();
    try {
      if (sessionRef.current) {
        await closeDeviceCaptureSession(sessionRef.current.id, sessionRef.current.token).catch(() => undefined);
      }
      await onBeforeStart?.();
      const nextSession = await createDeviceCaptureSession(activeOrganizationId, currentEquipmentTypeId(), context,quoteTargets,quoteOrderId);
      if (owner.disposed) {
        await closeDeviceCaptureSession(nextSession.id, nextSession.token).catch(() => undefined);
        return;
      }
      setExpired(false);
      setSession(nextSession);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Não foi possível iniciar a conexão com o celular.");
      setSession(null);
    } finally {
      owner.creating = false;
      setCreating(false);
    }
  }, [activeOrganizationId, disabled, creating, equipmentTypeId, context, standalonePhotos,quoteTargets,quoteOrderId,onBeforeStart,owner]);

  const openBridge = () => {
    setOpen(true);
    if (!sessionRef.current || expired) void startSession();
  };

  const endSession = async () => {
    const current = sessionRef.current;
    if (!current || ending) return;
    setEnding(true);
    setError("");
    try {
      await closeDeviceCaptureSession(current.id, current.token);
      sessionRef.current = null;
      setSession(null);
      setConnected(false);
      setExpired(false);
      resetCounters();
    } catch (closeError) {
      setOpen(true);
      setError(closeError instanceof Error ? closeError.message : "Não foi possível encerrar a conexão. Tente novamente.");
    } finally {
      setEnding(false);
    }
  };

  useEffect(() => {
    if (context !== "product" || !session?.id || expired || typeof productPhotoCount !== "number") return;
    const sessionId = session.id;
    const count = Math.min(4, Math.max(0, productPhotoCount));
    const hasCover = Boolean(productHasCover);
    // Serializar mudanças rápidas (remover, trocar, definir capa) evita aplicar contagem antiga.
    photoSyncQueueRef.current = photoSyncQueueRef.current.catch(() => undefined).then(async () => {
      if (sessionRef.current?.id !== sessionId) return;
      await syncProductCapturePhotos(sessionId, count, hasCover);
    }).catch(syncError => {
      if (sessionRef.current?.id === sessionId) {
        setError(syncError instanceof Error ? syncError.message : "Falha ao sincronizar fotos com o celular.");
        setOpen(true);
      }
    });
  }, [context, session?.id, expired, productPhotoCount, productHasCover]);

  useEffect(() => {
    if (captureOwner) return;
    owner.disposed = false;
    return () => disposeDeviceCaptureOwner(owner);
  }, [captureOwner, owner]);

  useEffect(() => {
    const bindCurrentDraft = () => {
      const current = sessionRef.current;
      if (!current) return;
      lastChecklistEventIdRef.current = 0;
      void bindDeviceCaptureChecklist(current.id, currentEquipmentTypeId()).catch(bindError => {
        setError(bindError instanceof Error ? bindError.message : "Não foi possível vincular o checklist ao celular.");
      });
    };
    const unsubscribe = context === "order" && !standalonePhotos ? subscribeNewOrderEntryChecklistDraft(bindCurrentDraft) : () => undefined;
    if (context === "order" && !standalonePhotos) bindCurrentDraft();
    return unsubscribe;
  }, [session?.id, equipmentTypeId, context, standalonePhotos]);

  useEffect(() => {
    if (!session || expired) return;
    let cancelled = false;

    const applySessionRow = (row: MobileSessionRealtimeRow) => {
      if (cancelled) return;
      const status = String(row.status || "active");
      const expiresAt = row.expires_at ? Date.parse(row.expires_at) : NaN;
      const isExpired = status !== "active" || (Number.isFinite(expiresAt) && expiresAt <= Date.now());
      if (isExpired) {
        setExpired(true);
        setConnected(false);
      }
    };

    const refresh = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (pollingRef.current) {
        refreshQueuedRef.current = true;
        return;
      }

      pollingRef.current = true;
      try {
        do {
          refreshQueuedRef.current = false;
          const checklistEnabled = context === "order" && !standalonePhotos && Boolean(currentEquipmentTypeId());
          const [captureResult, checklistEvents] = await Promise.all([
            pollDeviceCaptureSession(session.id, lastEventIdRef.current),
            checklistEnabled
              ? pollDeviceChecklistEvents(session.id, session.token, lastChecklistEventIdRef.current).catch(error => {
                  console.warn("[DEVICE CAPTURE] Checklist temporarily unavailable", error);
                  return [];
                })
              : Promise.resolve([]),
          ]);
          if (cancelled) return;

          if (captureResult.expiresAt && captureResult.expiresAt !== sessionRef.current?.expiresAt && sessionRef.current?.id === session.id) {
            setSession({ ...sessionRef.current, expiresAt: captureResult.expiresAt });
          }
          if (captureResult.status !== "active") {
            setExpired(true);
            setConnected(false);
          } else {
            setConnected(captureResult.connected);
            if (captureResult.connected && !errorRef.current) setOpen(false);
          }

          // Reconcile only attachments acknowledged in earlier passes, after
          // React has committed the receiving form. Never delete unrelated media.
          if(context!=="quote"&&!disabledRef.current&&presentCapturedRef.current){
            for(const [eventId,photo] of draftPhotosRef.current){
              if(cancelled)break;
              if(photo.acknowledged&&!presentCapturedRef.current(photo.file,photo.kind,eventId)){
                await finishCapturePhotoRemoval(session.id,eventId);
                draftPhotosRef.current.delete(eventId);
                setReceivedPhotos(current=>Math.max(0,current-1));
              }
            }
          }

          for (const event of captureResult.events) {
            if (cancelled || event.id <= lastEventIdRef.current) continue;
            if (event.type === "serial") {
              const value = event.value.trim();
              if (value) {
                onSerialRef.current(value);
                setLastSerial(value);
              }
              lastEventIdRef.current = event.id;
              continue;
            }

            try {
              let draftPhoto=draftPhotosRef.current.get(event.id);
              if(!draftPhoto){
                const file = await signedUrlToFile(event.signedUrl, event.fileName, event.mimeType, event.id);
                if (cancelled || sessionRef.current?.id !== session.id) break;
                await onPhotoRef.current(file, event.kind, event.quoteItemId,event.captureEventId);
                if(context!=="quote"&&(removeCapturedRef.current||context==="whatsapp")){
                  draftPhoto={file,kind:event.kind,acknowledged:false};
                  draftPhotosRef.current.set(event.id,draftPhoto);
                }
                setReceivedPhotos(current => current + 1);
              }
              if(draftPhoto&&!draftPhoto.acknowledged){
                await acknowledgeCapturePhoto(session.id,event.id);
                draftPhoto.acknowledged=true;
              }
              lastEventIdRef.current = event.id;
            } catch (photoError) {
              setError(photoError instanceof Error ? photoError.message : "Não foi possível receber uma foto do celular.");
              setOpen(true);
              break;
            }
          }

          for(const eventId of captureResult.captureRemovals){
            if(cancelled)break;
            const photo=draftPhotosRef.current.get(eventId);
            // A missing map entry cannot authorize a destination deletion.
            if(!photo)continue;
            try{
              if(disabledRef.current||!removeCapturedRef.current)throw Error("O formulário está ocupado. Tente novamente.");
              await removeCapturedRef.current(photo.file,photo.kind,eventId);
              await finishCapturePhotoRemoval(session.id,eventId);
              draftPhotosRef.current.delete(eventId);
              setReceivedPhotos(current=>Math.max(0,current-1));
            }catch(error){
              await finishCapturePhotoRemoval(session.id,eventId,error instanceof Error?error.message:"Não foi possível remover a foto.").catch(()=>undefined);
            }
          }
          for(const removal of captureResult.quoteRemovals){
            if(cancelled)break;
            if(!onRemoveQuotePhotoRef.current){await finishQuoteCapturePhotoRemoval(session.id,removal.event_id,"O orçamento não permite remover esta foto agora.");continue;}
            try{await onRemoveQuotePhotoRef.current(removal.photo_id,removal.quote_item_id);}
            catch(error){await finishQuoteCapturePhotoRemoval(session.id,removal.event_id,error instanceof Error?error.message:"Não foi possível remover a foto.").catch(()=>undefined);}
          }
          for (const event of checklistEvents) {
            if (cancelled || event.id <= lastChecklistEventIdRef.current) continue;
            if (event.type === "checklist") {
              applyDeviceEntryChecklistAnswer(event.itemKey, event.payload);
              setReceivedChecklistChanges(current => current + 1);
              lastChecklistEventIdRef.current = event.id;
              continue;
            }

            try {
              const file = await signedUrlToFile(event.signedUrl, event.fileName, event.mimeType, event.id);
              applyDeviceEntryChecklistPhoto(event.itemKey, file);
              setReceivedChecklistChanges(current => current + 1);
              lastChecklistEventIdRef.current = event.id;
            } catch (photoError) {
              setError(photoError instanceof Error ? photoError.message : "Não foi possível receber a foto do checklist.");
              setOpen(true);
              break;
            }
          }
        } while (refreshQueuedRef.current && !cancelled);
      } catch (pollError) {
        if (!cancelled) {
          setError(pollError instanceof Error ? pollError.message : "Falha na conexão com o celular.");
          setOpen(true);
        }
      } finally {
        pollingRef.current = false;
      }
    };

    const unsubscribe = subscribeMobileSessionRealtime({
      sessionId: session.id,
      presenceRole: "desktop",
      onMobilePresenceChange: value => {
        if (!cancelled) {
          setConnected(value);
          if (value && !errorRef.current) setOpen(false);
        }
      },
      onSessionChange: applySessionRow,
      onEventInsert: () => void refresh(),
      onPhotoRemovalRequested: context === "quote" || onRemoveCapturedPhoto ? () => void refresh() : undefined,
      onReady: () => void refresh(),
    });

    const expiresAtMs = Date.parse(session.expiresAt);
    const expiryTimer = Number.isFinite(expiresAtMs)
      ? window.setTimeout(() => {
          if (!cancelled) {
            void refresh();
          }
        }, Math.max(0, expiresAtMs - Date.now()) + 250)
      : null;

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    // Requests update existing rows; reconcile even if Realtime misses an event.
    const removalFallback = window.setInterval(refreshWhenVisible, 5000);
    void refresh();

    return () => {
      cancelled = true;
      refreshQueuedRef.current = false;
      if (expiryTimer !== null) window.clearTimeout(expiryTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      if (removalFallback !== null) window.clearInterval(removalFallback);
      unsubscribe();
    };
  }, [session?.id, session?.token, expired, equipmentTypeId, context, standalonePhotos, owner]);

  const captureUrl = session
    ? `${window.location.origin}/captura?session=${encodeURIComponent(session.id)}&token=${encodeURIComponent(session.token)}&context=${context}`
    : "";
  const fixedCaptureUrl = `${window.location.origin}/captura`;
  const expiryLabel = session?.expiresAt
    ? new Date(session.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : "";

  return (
    <>
      <AdminUseMobileButton
        connected={connected}
        className={buttonClassName}
        disabled={disabled || !activeOrganizationId}
        onClick={openBridge}
        title={context === "whatsapp" ? "Conectar celular à conversa do WhatsApp" : context === "customer_request" ? "Conectar celular ao pedido avulso" : context === "invoice" ? "Ler a nota fiscal pelo celular" : context === "quote" ? "Fotografar serviços do orçamento pelo celular" : context === "registration" ? "Fotografar o cadastro pelo celular" : standalonePhotos ? "Fotografar o veículo pelo celular" : context === "product" ? "Fotografar o produto e escanear seus códigos pelo celular" : "Usar a câmera do celular nesta OS"}
      />

      <AdminDialog
        open={open}
        onClose={() => setOpen(false)}
        title={context === "whatsapp" ? "Conectar celular à conversa do WhatsApp" : context === "customer_request" ? "Conectar celular ao pedido avulso" : context === "invoice" ? "Conectar celular para ler a nota fiscal" : context === "quote" ? "Conectar celular ao orçamento" : context === "registration" ? "Conectar celular ao cadastro" : standalonePhotos ? "Conectar celular ao veículo" : context === "product" ? "Conectar celular ao produto" : "Conectar celular à Nova OS"}
        description="No celular, abra a página fixa de captura. Conecte escaneando o QR ou digitando o código exibido abaixo."
        className="max-w-md"
      >
        <div className="space-y-4">
          {creating && <div className="flex min-h-64 flex-col items-center justify-center text-center"><Loader2 className="h-8 w-8 animate-spin text-[#0057e7]" /><p className="mt-3 text-sm font-bold text-[#5a6a82]">Gerando conexão segura...</p></div>}

          {!creating && error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}

          {!creating && session && !expired && <>
            <div className="flex justify-center rounded-2xl border border-[#0d1b2e]/8 bg-white p-5">
              <QRCodeSVG value={captureUrl} size={220} level="M" marginSize={2} />
            </div>

                        <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[#0057e7]/20 bg-[#eef5ff] px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-[#0057e7]"><Hash size={12} /> Código</p>
                <p className="whitespace-nowrap font-mono text-base font-black tracking-[0.07em] text-[#0d1b2e] sm:text-xl">{formatPairingCode(session.pairingCode)}</p>
              </div>
              <AdminButton variant="secondary" size="sm" className="shrink-0 !px-2 sm:!px-3"
                disabled={ending} loading={ending} loadingText="Encerrando..."
                onClick={() => void endSession()}><WifiOff size={14} /> <span className="sm:hidden">Encerrar</span><span className="hidden sm:inline">Encerrar conexão</span></AdminButton>
            </div>
            <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${connected ? "border-emerald-200 bg-emerald-50" : "border-[#0057e7]/20 bg-[#eef5ff]"}`}>
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${connected ? "bg-emerald-600 text-white" : "bg-[#0057e7] text-white"}`}>{connected ? <Wifi size={17} /> : <Smartphone size={17} />}</span>
              <div className="min-w-0 flex-1"><p className={`text-sm font-black ${connected ? "text-emerald-700" : "text-[#0d1b2e]"}`}>{connected ? "Celular conectado" : "Aguardando o celular"}</p><p className="mt-0.5 text-xs text-[#5a6a82]">{connected ? (context === "whatsapp" ? "Fotos, vídeos e localização aparecem na conversa no computador para revisão." : context === "customer_request" ? "As fotos aparecem automaticamente no pedido avulso." : context === "invoice" ? "Aponte a câmera para o QR Code ou código de barras da nota. A consulta começa sozinha neste computador." : context === "quote" ? "Selecione o serviço no celular. As fotos aparecem no card correspondente." : context === "registration" ? "A foto aparece automaticamente no cadastro." : standalonePhotos ? "Use Etiqueta para a placa e Equipamento para as demais fotos do veículo." : context === "product" ? "Fotos e códigos aparecem automaticamente no cadastro do produto." : "Série, fotos, vídeos e checklist aparecem automaticamente nesta OS.") : <>Abra <strong>{fixedCaptureUrl}</strong> no celular e use o QR ou o código.</>}</p></div>
            </div>

            {context !== "invoice" && <div className={`grid gap-2 ${standalonePhotos ? "grid-cols-2" : "grid-cols-3"}`}>
              <div className="rounded-xl border border-[#0d1b2e]/8 bg-[#f8fafc] px-3 py-3"><p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-[#5a6a82]"><Clock3 size={12} /> Expira</p><p className="mt-1 text-sm font-black text-[#0d1b2e]">{expiryLabel}</p></div>
              <div className="rounded-xl border border-[#0d1b2e]/8 bg-[#f8fafc] px-3 py-3"><p className="text-[10px] font-black uppercase tracking-wider text-[#5a6a82]">{context==="whatsapp"?"Mídias":"Fotos"}</p><p className="mt-1 text-sm font-black text-[#0d1b2e]">{receivedPhotos}</p></div>
              {!standalonePhotos && <div className="rounded-xl border border-[#0d1b2e]/8 bg-[#f8fafc] px-3 py-3"><p className="text-[10px] font-black uppercase tracking-wider text-[#5a6a82]">Checklist</p><p className="mt-1 text-sm font-black text-[#0d1b2e]">{receivedChecklistChanges}</p></div>}
            </div>}

            {!standalonePhotos && lastSerial && <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-700"><CheckCircle2 size={15} /> {context === "invoice" ? "Nota lida:" : context === "product" ? "Código recebido:" : "Série recebida:"} <span className="min-w-0 truncate font-black">{lastSerial}</span></div>}
            <p className="text-center text-[11px] leading-5 text-[#5a6a82]">QR e código são temporários e pertencem somente a esta sessão. Eles não dão acesso ao painel administrativo.</p>
          </>}

          {!creating && expired && <div className="space-y-4 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700"><Clock3 size={22} /></div><div><p className="text-base font-black text-[#0d1b2e]">A conexão expirou</p><p className="mt-1 text-sm text-[#5a6a82]">Gere uma nova conexão para receber um novo QR e um novo código.</p></div><AdminButton onClick={() => void startSession()}><RefreshCw size={14} /> Gerar nova conexão</AdminButton></div>}

          {!creating && !session && !error && <AdminButton onClick={() => void startSession()} className="w-full"><Smartphone size={15} /> Gerar conexão</AdminButton>}
          {!creating && !session && error && <div className="flex justify-end"><AdminButton onClick={() => void startSession()}><RefreshCw size={14} /> Tentar novamente</AdminButton></div>}
        </div>
      </AdminDialog>
    </>
  );
}

