import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { X, Camera, CheckCircle2, Download, Hash, ImagePlus, Loader2, MapPin, RotateCcw, RotateCw, ScanLine, Send, Smartphone, Trash2, Unplug, Video, Wifi, WifiOff } from "lucide-react";
import { isOrderVideoFile, MAX_ORDER_VIDEO_BYTES, MAX_ORDER_VIDEOS } from "@/features/orders/domain/order-image";
import { useLocation, useParams } from "react-router";
const isVideoMime = (mime?: string) => String(mime || "").startsWith("video/");
import { pairMobileOrderEditCode } from "@/features/orders/infrastructure/order-mobile-edit.gateway";
import { pairMobileOrderChecklistCode } from "@/features/checklists/infrastructure/order-mobile-checklist.gateway";
import { MobileEntryChecklist } from "./MobileEntryChecklist";
import { FiscalCodeScanner } from "./FiscalCodeScanner";
import { fiscalScanErrorMessage, parseFiscalScan } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";
import { MobilePendingFiles } from "@/features/device-capture/presentation/MobilePendingFiles";
import { subscribeMobileSessionRealtime } from "@/features/device-capture/infrastructure/mobile-session-realtime";
import {
  connectDeviceCaptureByCode,
  connectDeviceCaptureSession,
  sendDeviceCaptureSerial,
  sendDeviceCaptureLocation,
  uploadDeviceCapturePhoto,
  type DeviceCapturePhotoKind,
  type QuoteCaptureTarget,
  type QuoteCapturePhoto,
  requestQuoteCapturePhotoRemoval,
} from "@/features/orders/infrastructure/device-capture.gateway";

const SERIAL_BARCODE_FORMATS = [
  "code_128",
  "code_39",
  "code_93",
  "codabar",
  "ean_13",
  "ean_8",
  "itf",
  "upc_a",
  "upc_e",
  "qr_code",
  "data_matrix",
] as const;

type ScannerControls = { stop: () => void };
type Notice = { text: string; type: "success" | "error" } | null;
type Pairing = { sessionId: string; token: string };
const CAPTURE_STORAGE_KEY = "unionworld:mobile-capture-session";
function readCapturePairing(): Pairing | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CAPTURE_STORAGE_KEY) || "null");
    return saved?.sessionId && saved?.token ? {sessionId:String(saved.sessionId),token:String(saved.token)} : null;
  } catch { return null; }
}
function storeCapturePairing(value: Pairing | null) {
  try {
    if (value) sessionStorage.setItem(CAPTURE_STORAGE_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(CAPTURE_STORAGE_KEY);
  } catch { /* Storage may be blocked by browser privacy settings. */ }
}
function isClosedCapture(message: string) {
  return /conexão (?:expirou|foi encerrada)|sessão (?:de captura )?(?:inválida|expirada|não encontrada)|acesso.*(?:removido|não está mais disponível)/i.test(message);
}
type NativeBarcode = { rawValue?: string | null };
type NativeBarcodeDetector = { detect: (source: unknown) => Promise<NativeBarcode[]> };
type NativeBarcodeDetectorConstructor = {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

type MobileScanTarget =
  | { kind: "capture"; sessionId: string; token: string }
  | { kind: "edit" | "checklist"; sessionId: string; token: string; mode?: "documents" | "payment-proof" | "terminal-return" | "terminal-disposal" };

type CaptureInstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

// QR links can open any of the three temporary Union World mobile sessions.
// Only known routes on the current/official host are accepted; never open a URL from the QR directly.
function parsePairingPayload(value: string): MobileScanTarget | null {
  const raw = value.trim();
  if (!raw) return null;
  if (raw.startsWith("UNIONWORLD_CAPTURE|") || raw.startsWith("ARTVIDEO_CAPTURE|")) {
    const [, sessionId, token] = raw.split("|");
    return sessionId && token ? { kind: "capture", sessionId, token } : null;
  }

  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin && url.origin !== "https://unionworld.com.br" && url.origin !== "https://www.unionworld.com.br") return null;

    const captureMatch = url.pathname.match(/^\/captura(?:\/([^/]+))?\/?$/);
    const kind = captureMatch ? "capture"
      : url.pathname === "/editar-os-mobile" || url.pathname === "/editar-os-mobile/" ? "edit"
      : url.pathname === "/checklist-mobile" || url.pathname === "/checklist-mobile/" ? "checklist"
      : null;
    if (!kind) return null;

    const sessionId = url.searchParams.get("session") || captureMatch?.[1] || "";
    const token = url.searchParams.get("token") || "";
    if (!sessionId || !token) return null;

    return kind === "checklist"
      ? { kind, sessionId, token, mode: url.searchParams.get("mode") === "payment-proof" ? "payment-proof" : url.searchParams.get("mode") === "documents" ? "documents" : url.searchParams.get("mode")==="terminal-return"?"terminal-return":url.searchParams.get("mode")==="terminal-disposal"?"terminal-disposal":undefined }
      : { kind, sessionId, token };
  } catch {
    return null;
  }
}

function navigateToMobileSession(target: Extract<MobileScanTarget, { kind: "edit" | "checklist" }>) {
  const route = target.kind === "edit" ? "/editar-os-mobile" : "/checklist-mobile";
  const params = new URLSearchParams({ session: target.sessionId, token: target.token });
  if (target.mode === "documents" || target.mode === "payment-proof" || target.mode==="terminal-return" || target.mode==="terminal-disposal") params.set("mode", target.mode);
  window.location.assign(`${route}?${params.toString()}`);
}

function pairingCodeDigits(value: string) {
  return value.replace(/\D/g, "").slice(0, 8);
}

function formatPairingCode(value: string) {
  const digits = pairingCodeDigits(value);
  return digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;
}

async function decodeSerialFromPhoto(file: File) {
  const Detector = (globalThis as typeof globalThis & { BarcodeDetector?: NativeBarcodeDetectorConstructor }).BarcodeDetector;

  if (Detector && typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      let formats: string[] | undefined;
      if (typeof Detector.getSupportedFormats === "function") {
        const supported = await Detector.getSupportedFormats();
        const supportedSet = new Set(supported);
        formats = SERIAL_BARCODE_FORMATS.filter(format => supportedSet.has(format));
      }
      const detector = formats?.length ? new Detector({ formats }) : new Detector();
      bitmap = await createImageBitmap(file);
      const results = await detector.detect(bitmap);
      const value = results.find(item => item.rawValue?.trim())?.rawValue?.trim();
      if (value) return value;
    } catch {
      // ZXing abaixo continua como fallback para fotos e navegadores sem BarcodeDetector completo.
    } finally {
      bitmap?.close();
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const reader = new BrowserMultiFormatReader();
    const result = await reader.decodeFromImageUrl(objectUrl);
    const value = result.getText().trim();
    if (value) return value;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  throw new Error("Não foi possível identificar um código nessa foto.");
}

// Gira os pixels de verdade antes do upload. PNG intermediário evita uma
// segunda compressão com perdas; o gateway mantém os presets de foto/etiqueta.
async function rotateOrderPhoto(file: File, rotation: number, kind: DeviceCapturePhotoKind): Promise<File> {
  if (rotation === 0) return file;
  if (file.size > 25 * 1024 * 1024) throw new Error("A imagem deve ter no máximo 25 MB.");
  const url = URL.createObjectURL(file);
  const image = new Image();
  let canvas: HTMLCanvasElement | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Não foi possível abrir a foto."));
      image.src = url;
    });
    const maxDimension = kind === "label" ? 2200 : 1600;
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const sideways = rotation === 90 || rotation === 270;
    const output = document.createElement("canvas");
    canvas = output;
    output.width = sideways ? height : width;
    output.height = sideways ? width : height;
    const ctx = output.getContext("2d");
    if (!ctx) throw new Error("Não foi possível girar a foto neste navegador.");
    ctx.translate(output.width / 2, output.height / 2);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.drawImage(image, -width / 2, -height / 2, width, height);
    const blob = await new Promise<Blob | null>(resolve => output.toBlob(resolve, "image/png"));
    if (!blob?.size) throw new Error("Não foi possível salvar a foto girada.");
    return new File([blob], (file.name.replace(/\.[^.]+$/, "") || "foto") + ".png", { type: "image/png" });
  } finally {
    image.onload = null;
    image.onerror = null;
    image.src = "";
    URL.revokeObjectURL(url);
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

export function MobileDeviceCapturePage() {
  const { sessionId: routeSessionId = "" } = useParams();
  const location = useLocation();
  const initialParams = new URLSearchParams(location.search);
  const initialSessionId = initialParams.get("session") || routeSessionId;
  const initialToken = initialParams.get("token") || "";
  const initialPairing = initialSessionId && initialToken
    ? { sessionId: initialSessionId, token: initialToken }
    : null;

  const [pairing, setPairing] = useState<Pairing | null>(() => initialPairing || readCapturePairing());
  const [locating,setLocating]=useState(false);
  const whatsappCameraRef=useRef<HTMLInputElement>(null);
  const whatsappGalleryRef=useRef<HTMLInputElement>(null);
  const whatsappVideoRef=useRef<HTMLInputElement>(null);
  const [captureContext, setCaptureContext] = useState<"order" | "product" | "registration" | "quote" | "invoice" | "customer_request" | "whatsapp">(initialParams.get("context") === "whatsapp" ? "whatsapp" : initialParams.get("context") === "customer_request" ? "customer_request" : initialParams.get("context") === "invoice" ? "invoice" : initialParams.get("context") === "quote" ? "quote" : initialParams.get("context") === "registration" ? "registration" : initialParams.get("context") === "product" ? "product" : "order");
  const [connectionState, setConnectionState] = useState<"idle" | "checking" | "connected" | "expired">(
    pairing ? "checking" : "idle",
  );
  const [expiresAt, setExpiresAt] = useState("");
  const [connectionInterrupted, setConnectionInterrupted] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  const [videoCount, setVideoCount] = useState(0);
  const [hasCover, setHasCover] = useState(false);
  const [quoteTargets,setQuoteTargets]=useState<QuoteCaptureTarget[]>([]);
  const [quoteItemId,setQuoteItemId]=useState("");
  const [quotePhotos,setQuotePhotos]=useState<QuoteCapturePhoto[]>([]);
  const [capturePhotos,setCapturePhotos]=useState<QuoteCapturePhoto[]>([]);
  const [captureCanRemove,setCaptureCanRemove]=useState(false);
  const [quoteCanRemove,setQuoteCanRemove]=useState(false);
  const [removingQuotePhoto,setRemovingQuotePhoto]=useState<number|null>(null);
  const [viewQuotePhoto,setViewQuotePhoto]=useState<QuoteCapturePhoto|null>(null);
  const applyQuotePhotoState=(state:any)=>{setQuotePhotos(Array.isArray(state.quote_photos)?state.quote_photos:[]);setCapturePhotos(Array.isArray(state.capture_photos)?state.capture_photos:[]);setQuoteCanRemove(state.quote_can_remove===true);setCaptureCanRemove(state.capture_can_remove===true);setPhotoCount(Number(state.photo_count||0));setVideoCount(Number(state.video_count||0));};
  const quoteCameraRef=useRef<HTMLInputElement>(null);
  const quoteGalleryRef=useRef<HTMLInputElement>(null);
  const [serial, setSerial] = useState("");
  const [serialSending, setSerialSending] = useState(false);
  const [serialPhotoReading, setSerialPhotoReading] = useState(false);
  const [pairingCode, setPairingCode] = useState("");
  const [pairingCodeBusy, setPairingCodeBusy] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<DeviceCapturePhotoKind | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<{ file: File; kind: DeviceCapturePhotoKind; uploadId: string } | null>(null);
  const [retryUpload,setRetryUpload] = useState<{file:File;kind:DeviceCapturePhotoKind;uploadId:string;targetId?:string}|null>(null);
  const [retryUrl,setRetryUrl] = useState("");
  const [photoRotation, setPhotoRotation] = useState(0);
  const [previewUrl, setPreviewUrl] = useState("");
  const confirmingPhotoRef = useRef(false);
  const photoPreviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pendingPhoto) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(pendingPhoto.file);
    setPreviewUrl(url);
    photoPreviewRef.current?.scrollIntoView({ block: "nearest" });
    return () => URL.revokeObjectURL(url);
  }, [pendingPhoto]);
  useEffect(() => {
    if (!retryUpload) { setRetryUrl(""); return; }
    const url=URL.createObjectURL(retryUpload.file); setRetryUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [retryUpload]);
  // Only switching to another session discards a previous draft photo.
  // Network interruptions keep the original file available for a manual retry.
  useEffect(() => {
    setPendingPhoto(null);
    setRetryUpload(null);
    setPhotoRotation(0);
  }, [pairing?.sessionId]);
  const [pairScannerOpen, setPairScannerOpen] = useState(false);
  const [invoiceSent, setInvoiceSent] = useState("");
  const [invoiceScanRound, setInvoiceScanRound] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [unconfirmedFiles,setUnconfirmedFiles]=useState<File[]>([]);
  const keepUnconfirmedFiles=(files:File[])=>setUnconfirmedFiles(current=>[...current,...files.filter(file=>!current.includes(file))]);
  const [canInstall, setCanInstall] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const installPromptRef = useRef<CaptureInstallPrompt | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerControlsRef = useRef<ScannerControls | null>(null);
  const serialCaptureInputRef = useRef<HTMLInputElement>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);
  const coverGalleryInputRef = useRef<HTMLInputElement>(null);
  const equipmentInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const videoCameraInputRef = useRef<HTMLInputElement>(null);

  const removeCapturePhoto=async(photo:QuoteCapturePhoto)=>{
    if(!pairing||removingQuotePhoto!==null||!(captureContext==="quote"?quoteCanRemove:captureCanRemove)||photo.state!=="received")return;
    setRemovingQuotePhoto(photo.id);setNotice(null);
    try{
      await requestQuoteCapturePhotoRemoval(pairing.sessionId,pairing.token,photo.id);
      const setPhotos=captureContext==="quote"?setQuotePhotos:setCapturePhotos;
      setPhotos(current=>current.map(item=>item.id===photo.id?{...item,state:"removing",remove_error:undefined}:item));
      try{applyQuotePhotoState(await connectDeviceCaptureSession(pairing.sessionId,pairing.token));}catch{/* next poll reconciles */}
      setViewQuotePhoto(null);
    }catch(error){setNotice({text:error instanceof Error?error.message:"Não foi possível remover a foto.",type:"error"});}
    finally{setRemovingQuotePhoto(null);}
  };

  const stopPairScanner = () => {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    setPairScannerOpen(false);
  };

  const keepFixedCaptureUrl = () => {
    if (window.location.pathname !== "/captura" || window.location.search) {
      window.history.replaceState(window.history.state, "", "/captura");
    }
  };

  const disconnectDevice = () => {
    stopPairScanner();
    storeCapturePairing(null);
    setPairing(null);
    setConnectionInterrupted(false);
    setConnectionState("idle");
    setExpiresAt("");
    setPhotoCount(0);
    setQuotePhotos([]);
    setCapturePhotos([]);
    setViewQuotePhoto(null);
    setHasCover(false);
    setSerial("");
    setPairingCode("");
    setNotice(null);
    keepFixedCaptureUrl();
  };

  useEffect(() => {
    document.title = "Union Captura";
    // Use a separate PWA identity only on the capture route; the CRM's main manifest stays intact.
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const originalManifest = manifestLink?.getAttribute("href") || "";
    const appleTitle = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    const originalAppleTitle = appleTitle?.getAttribute("content") || "";
    manifestLink?.setAttribute("href", "/captura.webmanifest");
    appleTitle?.setAttribute("content", "Union Captura");

    const installed = window.matchMedia("(display-mode: standalone)").matches
      || Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    setIsInstalled(installed);
    const beforeInstall = (event: Event) => {
      if (installed) return;
      event.preventDefault();
      installPromptRef.current = event as CaptureInstallPrompt;
      setCanInstall(true);
    };
    const onInstalled = () => {
      installPromptRef.current = null;
      setCanInstall(false);
      setIsInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", beforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      scannerControlsRef.current?.stop();
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      if (manifestLink) manifestLink.setAttribute("href", originalManifest);
      if (appleTitle) appleTitle.setAttribute("content", originalAppleTitle);
    };
  }, []);

  const installCaptureApp = async () => {
    const prompt = installPromptRef.current;
    if (!prompt) return;
    installPromptRef.current = null;
    setCanInstall(false);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === "accepted") setIsInstalled(true);
    } catch {
      // The browser menu remains available if the install prompt was dismissed.
    }
  };

  useEffect(() => {
    if (!pairing) return;
    let cancelled = false;
    let busy = false;
    let finished = false;
    storeCapturePairing(pairing);

    const connect = async () => {
      if (cancelled || busy || finished || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const result = await connectDeviceCaptureSession(pairing.sessionId, pairing.token);
        if (cancelled) return;
        finished = true;
        setConnectionInterrupted(false);
        setNotice(null);
        setConnectionState("connected");
        setExpiresAt(String(result.expires_at || ""));
        setPhotoCount(Number(result.photo_count || 0));
        setHasCover(Boolean(result.has_cover));
        setQuoteTargets(Array.isArray(result.quote_targets)?result.quote_targets:[]);
        applyQuotePhotoState(result);
        setQuoteItemId(current=>Array.isArray(result.quote_targets)&&result.quote_targets.some((target:QuoteCaptureTarget)=>target.id===current)?current:"");
        setCaptureContext(result.capture_context === "whatsapp" ? "whatsapp" : result.capture_context === "customer_request" ? "customer_request" : result.capture_context === "invoice" ? "invoice" : result.capture_context === "quote" ? "quote" : result.capture_context === "registration" ? "registration" : result.capture_context === "product" ? "product" : "order");
        keepFixedCaptureUrl();
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "Não foi possível conectar.";
        if (isClosedCapture(message)) {
          finished = true;
          stopPairScanner();
          storeCapturePairing(null);
          setConnectionState("expired");
          setNotice({ text: message, type: "error" });
          keepFixedCaptureUrl();
        } else {
          setConnectionInterrupted(true);
          setNotice({ text: "Conexão temporariamente indisponível. Tentando reconectar.", type: "error" });
        }
      } finally { busy = false; }
    };

    setConnectionState("checking");
    void connect();
    const retry = window.setInterval(() => void connect(), 5000);
    const resume = () => { void connect(); };
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);

    return () => {
      cancelled = true;
      window.clearInterval(retry);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [pairing?.sessionId, pairing?.token]);

  useEffect(() => {
    if (!pairing || connectionState !== "connected") return;
    return subscribeMobileSessionRealtime({
      sessionId: pairing.sessionId,
      presenceRole: "mobile",
      onSessionChange: row => {
        if (row.status && row.status !== "active") {
          storeCapturePairing(null);
          setConnectionState("expired");
          setNotice({ text: "A conexão foi encerrada no computador.", type: "error" });
          return;
        }
        if (row.expires_at) setExpiresAt(row.expires_at);
        if (captureContext === "product") {
          if (typeof row.product_photo_count === "number") setPhotoCount(row.product_photo_count);
          if (typeof row.product_has_cover === "boolean") setHasCover(row.product_has_cover);
        }
      },
    });
  }, [pairing?.sessionId, connectionState, captureContext]);

  // O Realtime pode não publicar alterações para um celular sem login no CRM.
  // Consultar o estado da sessão garante atualização bidirecional mesmo sem esse canal.
  useEffect(() => {
    if (!pairing || connectionState !== "connected") return;
    let cancelled = false;
    let busy = false;
    const refreshPhotoState = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const state = await connectDeviceCaptureSession(pairing.sessionId, pairing.token);
        if (cancelled) return;
        setConnectionInterrupted(false);
        if (state.expires_at) setExpiresAt(String(state.expires_at));
        applyQuotePhotoState(state);
        if (state.capture_context === "product") {
          setPhotoCount(Number(state.photo_count || 0));
          setHasCover(Boolean(state.has_cover));
        }
      } catch (refreshError) {
        if (cancelled) return;
        const message = refreshError instanceof Error ? refreshError.message : "Não foi possível atualizar a conexão.";
        if (isClosedCapture(message)) {
          storeCapturePairing(null);
          setConnectionState("expired");
          setNotice({ text: message, type: "error" });
        } else {
          setConnectionInterrupted(true);
        }
      } finally {
        busy = false;
      }
    };
    const interval = window.setInterval(() => { void refreshPhotoState(); }, 5000);
    const onVisible = () => { if (document.visibilityState === "visible") void refreshPhotoState(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    void refreshPhotoState();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [pairing?.sessionId, pairing?.token, connectionState]);

  // The server owns expiry; a stale local timer must not expire a renewed lease.
  // The visible/online heartbeat above revalidates it after camera or gallery use.

  const connectByCode = async () => {
    const code = pairingCodeDigits(pairingCode);
    if (code.length !== 8 || pairingCodeBusy) return;
    stopPairScanner();
    setPairingCodeBusy(true);
    setNotice(null);
    try {
      // Codes are scoped to distinct Edge Functions. Try each authorized pairing flow
      // and redirect only after the backend confirms which session owns the code.
      try {
        const result = await connectDeviceCaptureByCode(code);
        setPairing({ sessionId: result.sessionId, token: result.token });
        setConnectionState("checking");
        setExpiresAt(result.expiresAt);
        setPhotoCount(0);
        setHasCover(false);
        setSerial("");
        return;
      } catch { /* Not a new-order capture code. */ }

      try {
        const session = await pairMobileOrderEditCode(code);
        navigateToMobileSession({ kind: "edit", sessionId: session.id, token: session.token });
        return;
      } catch { /* Not an order-edit code. */ }

      try {
        const session = await pairMobileOrderChecklistCode(code);
        navigateToMobileSession({ kind: "checklist", sessionId: session.id, token: session.token, mode: session.mode });
        return;
      } catch { /* Not a checklist/documents code. */ }

      setNotice({ text: "Código não reconhecido ou expirado. Confira os 8 dígitos e gere uma nova conexão, se necessário.", type: "error" });
    } finally {
      setPairingCodeBusy(false);
    }
  };

  const sendSerial = async (value = serial) => {
    const nextSerial = value.trim();
    if (!nextSerial || connectionState !== "connected" || !pairing) return;
    setSerialSending(true);
    setNotice(null);
    try {
      await sendDeviceCaptureSerial(pairing.sessionId, pairing.token, nextSerial);
      setSerial(nextSerial);
      setNotice({ text: "Número de série enviado para o computador.", type: "success" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Não foi possível enviar o número de série.", type: "error" });
    } finally {
      setSerialSending(false);
    }
  };

  const startPairScanner = async () => {
    if (pairScannerOpen) return;
    setNotice(null);
    setPairScannerOpen(true);
    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const video = videoRef.current;
      if (!video) throw new Error("Não foi possível preparar a câmera.");
      const reader = new BrowserMultiFormatReader();
      const controls = await reader.decodeFromConstraints(
        { audio: false, video: { facingMode: { ideal: "environment" } } },
        video,
        (result, _error, callbackControls) => {
          if (!result) return;
          const value = result.getText().trim();
          if (!value) return;
          callbackControls.stop();
          scannerControlsRef.current = null;
          setPairScannerOpen(false);

          const nextPairing = parsePairingPayload(value);
          if (!nextPairing) {
            setNotice({ text: "Esse QR não é uma conexão de Usar celular válida da Union World.", type: "error" });
            return;
          }
          if (nextPairing.kind === "edit" || nextPairing.kind === "checklist") {
            navigateToMobileSession(nextPairing);
            return;
          }
          setPairing({ sessionId: nextPairing.sessionId, token: nextPairing.token });
          setConnectionState("checking");
          setPhotoCount(0);
          setHasCover(false);
          setSerial("");
          setExpiresAt("");
        },
      );
      scannerControlsRef.current = controls;
    } catch (error) {
      scannerControlsRef.current?.stop();
      scannerControlsRef.current = null;
      setPairScannerOpen(false);
      setNotice({ text: error instanceof Error ? error.message : "Não foi possível abrir a câmera.", type: "error" });
    }
  };

  const readSerialPhoto = async (file?: File) => {
    if (!file || connectionState !== "connected" || !pairing || serialPhotoReading) return;
    setSerialPhotoReading(true);
    setNotice(null);
    try {
      const value = await decodeSerialFromPhoto(file);
      setSerial(value);
      setNotice({ text: "Número de série identificado. Revise e toque no aviãozinho para enviar.", type: "success" });
    } catch (error) {
      setNotice({
        text: error instanceof Error
          ? `${error.message} Tire outra foto aproximando a etiqueta e garantindo que o código esteja nítido.`
          : "Não foi possível ler o código da foto. Tire outra foto da etiqueta.",
        type: "error",
      });
    } finally {
      setSerialPhotoReading(false);
    }
  };

  const uploadPhoto = async (kind: DeviceCapturePhotoKind, file?: File, uploadId = crypto.randomUUID(), targetId = captureContext === "quote" ? quoteItemId : undefined): Promise<boolean> => {
    if (!file || connectionState !== "connected" || !pairing) return false;
    if (captureContext === "product" && kind !== "label") {
      setNotice({ text: "Pelo celular, envie somente a foto da capa do produto.", type: "error" });
      return false;
    }
    if (captureContext !== "order" && retryUpload && retryUpload.file !== file) {
      setNotice({text:"Conclua ou descarte a foto pendente antes de selecionar outra.",type:"error"});
      return false;
    }
    setUploadingKind(kind);
    setNotice(null);
    if (captureContext !== "order") setRetryUpload({file,kind,uploadId,targetId});
    try {
      if(captureContext==="quote"&&!targetId)throw Error("Selecione o serviço antes de enviar.");
      const result = await uploadDeviceCapturePhoto(pairing.sessionId, pairing.token, kind, file,targetId,uploadId,captureContext==="whatsapp");
      setRetryUpload(null);
      if (result.isVideo) setVideoCount(result.videoCount); else setPhotoCount(result.photoCount);
      try{const state = await connectDeviceCaptureSession(pairing.sessionId,pairing.token); applyQuotePhotoState(state); if(state.expires_at)setExpiresAt(String(state.expires_at)); setConnectionInterrupted(false);}catch{/* Próxima atualização da sessão recupera a galeria. */}
      if (captureContext === "product") setHasCover(result.hasCover);
      setNotice({
        text: captureContext === "whatsapp" ? "Mídia enviada ao computador. Revise e envie na conversa." : captureContext === "customer_request" ? "Foto enviada. Aguardando confirmação do computador." : result.isVideo ? "Vídeo adicionado aos registros do sintoma." : captureContext === "quote" ? "Foto enviada. Aguardando confirmação do computador." : captureContext === "registration" ? "Foto enviada para o cadastro." : captureContext === "product" ? (kind === "label" ? "Foto da capa enviada para o cadastro." : "Foto da galeria enviada para o cadastro.") : kind === "label" ? "Foto da etiqueta enviada para o computador." : "Foto adicionada aos registros do sintoma.",
        type: "success",
      });
      return true;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Não foi possível enviar a foto.", type: "error" });
      return false;
    } finally {
      setUploadingKind(null);
    }
  };

  const shareWhatsAppLocation = () => {
    if(!pairing || connectionState!=="connected" || locating || !navigator.geolocation)return;
    setLocating(true);setNotice(null);
    navigator.geolocation.getCurrentPosition(async position=>{
      try{
        await sendDeviceCaptureLocation(pairing.sessionId,pairing.token,position.coords.latitude,position.coords.longitude);
        setNotice({text:"Localização enviada ao computador para revisão.",type:"success"});
      }catch(error){setNotice({text:error instanceof Error?error.message:"Não foi possível enviar a localização.",type:"error"});}
      finally{setLocating(false);}
    },()=>{setLocating(false);setNotice({text:"Não foi possível obter a localização. Verifique a permissão do navegador.",type:"error"});},{enableHighAccuracy:true,timeout:15000,maximumAge:0});
  };

  // Vídeo da OS: sem revisão de rotação; vai direto ao computador pelo mesmo canal das fotos.
  const sendOrderVideo = (file?: File) => {
    if (!file || captureContext !== "order" || connectionState !== "connected" || !pairing || videoCount >= MAX_ORDER_VIDEOS || uploadingKind || pendingPhoto) return;
    if (!isOrderVideoFile(file)) { setNotice({ text: "Selecione um arquivo de vídeo (MP4, MOV ou WebM).", type: "error" }); return; }
    if (file.size > MAX_ORDER_VIDEO_BYTES) { setNotice({ text: "O vídeo deve ter no máximo 50 MB.", type: "error" }); return; }
    void uploadPhoto("equipment", file);
  };

  const previewOrderPhoto = (kind: DeviceCapturePhotoKind, file?: File) => {
    if (!file || captureContext !== "order" || connectionState !== "connected" || !pairing || photoCount >= 5 || uploadingKind || pendingPhoto) return;
    setNotice(null);
    setPhotoRotation(0);
    setPendingPhoto({ file, kind, uploadId: crypto.randomUUID() });
  };

  const confirmOrderPhoto = async () => {
    if (!pendingPhoto || confirmingPhotoRef.current || uploadingKind || !pairing || connectionState !== "connected") return;
    confirmingPhotoRef.current = true;
    setUploadingKind(pendingPhoto.kind);
    setNotice(null);
    try {
      const file = await rotateOrderPhoto(pendingPhoto.file, photoRotation, pendingPhoto.kind);
      if (await uploadPhoto(pendingPhoto.kind, file, pendingPhoto.uploadId)) {
        setPendingPhoto(null);
        setPhotoRotation(0);
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Não foi possível girar a foto.", type: "error" });
    } finally {
      confirmingPhotoRef.current = false;
      setUploadingKind(null);
    }
  };

  const expiryLabel = expiresAt
    ? new Date(expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : "";

  if (connectionState === "checking") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f5f7fa] p-6">
        <div className="text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#0057e7]" />
          <p className="mt-3 text-sm font-bold text-[#5a6a82]">{connectionInterrupted ? "Reconectando ao computador..." : "Conectando ao computador..."}</p>
          {connectionInterrupted && <button type="button" onClick={disconnectDevice} className="mt-4 rounded-xl border px-4 py-2 text-sm font-bold">Usar outro código</button>}
        </div>
      </div>
    );
  }

  if (connectionState === "idle" || connectionState === "expired") {
    return (
      <div className="min-h-dvh bg-[#f5f7fa] pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <header className="border-b border-white/10 bg-[#0d1b2e] px-4 pb-5 pt-[calc(1rem+env(safe-area-inset-top))] text-white shadow-lg">
          <div className="mx-auto flex max-w-lg items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0057e7]"><Smartphone size={22} /></span>
            <div><h1 className="text-base font-black">Union World Captura</h1><p className="mt-0.5 text-xs text-white/65">Dispositivo auxiliar para Ordens de Serviço</p></div>
          </div>
        </header>

        <main className="mx-auto max-w-lg space-y-4 p-4">
        <MobilePendingFiles files={unconfirmedFiles} onClear={()=>setUnconfirmedFiles([])}/>
          {connectionInterrupted && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">Conexão instável. A foto pendente será mantida; tente enviar novamente quando a conexão retornar.</div>}
        {notice && <div role={notice.type === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm font-bold ${notice.type === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>{notice.text}</div>}

          {retryUpload && retryUrl && <section className="rounded-2xl border border-amber-200 bg-white p-4"><p className="text-sm font-bold">Foto pendente de envio</p><a href={retryUrl} download={retryUpload.file.name || "foto.jpg"} className="mt-2 flex min-h-11 items-center justify-center gap-2 rounded-xl border text-sm font-bold"><Download size={17}/> Salvar foto no celular</a></section>}
          {pendingPhoto && previewUrl && <section className="rounded-2xl border border-amber-200 bg-white p-4"><p className="text-sm font-bold text-[#0d1b2e]">Foto não enviada</p><p className="mt-1 text-xs text-[#5a6a82]">Salve a foto no celular antes de conectar outra OS.</p><img src={previewUrl} alt="Foto pendente" className="my-3 max-h-44 w-full object-contain"/><a href={previewUrl} download={pendingPhoto.file.name || "foto.jpg"} className="flex min-h-11 items-center justify-center gap-2 rounded-xl border text-sm font-bold"><Download size={17}/> Salvar foto no celular</a></section>}
          <section className="overflow-hidden rounded-3xl border border-[#0d1b2e]/8 bg-white shadow-sm">
            <div className="p-5 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e8eef8] text-[#0057e7]"><ScanLine size={28} /></span>
              <h2 className="mt-4 text-xl font-black text-[#0d1b2e]">Conectar a uma OS</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#5a6a82]">No CRM, clique em <strong>Usar celular</strong> na Nova OS, edição, documentos ou checklist e escaneie o QR ou informe o código.</p>
            </div>

            <div className="border-t border-[#0d1b2e]/8 p-4">
              {pairScannerOpen && (
                <div className="mb-3 overflow-hidden rounded-2xl bg-black">
                  <div className="relative">
                    <video ref={videoRef} muted playsInline className="aspect-[4/3] w-full object-cover" />
                    <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.28)]" />
                    <div className="pointer-events-none absolute inset-x-12 top-1/2 h-px bg-red-500 shadow-[0_0_10px_rgba(239,68,68,.9)]" />
                  </div>
                </div>
              )}

              {!pairScannerOpen ? (
                <button type="button" onClick={() => void startPairScanner()} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#0057e7] px-4 text-sm font-black text-white active:bg-[#0046c0]"><ScanLine size={20} /> Escanear QR Code</button>
              ) : (
                <button type="button" onClick={stopPairScanner} className="min-h-12 w-full rounded-xl border border-[#0d1b2e]/15 bg-white px-4 text-sm font-black text-[#0d1b2e]">Cancelar leitura</button>
              )}

              <div className="my-4 flex items-center gap-3"><span className="h-px flex-1 bg-[#0d1b2e]/10" /><span className="text-[10px] font-black uppercase tracking-widest text-[#8a97a8]">ou</span><span className="h-px flex-1 bg-[#0d1b2e]/10" /></div>

              <div className="rounded-2xl border border-[#0d1b2e]/10 bg-[#f8fafc] p-3">
                <label htmlFor="capture-pair-code" className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-[#5a6a82]"><Hash size={13} /> Código de conexão</label>
                <div className="mt-2 flex gap-2">
                  <input
                    id="capture-pair-code"
                    value={formatPairingCode(pairingCode)}
                    onChange={event => setPairingCode(pairingCodeDigits(event.target.value))}
                    onKeyDown={event => { if (event.key === "Enter") void connectByCode(); }}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9 ]*"
                    maxLength={9}
                    placeholder="0000 0000"
                    aria-label="Código de conexão de 8 dígitos"
                    className="min-w-0 flex-1 rounded-xl border border-[#0d1b2e]/15 bg-white px-3 py-3 text-center font-mono text-lg font-black tracking-[0.16em] text-[#0d1b2e] outline-none focus:border-[#0057e7] focus:ring-2 focus:ring-[#0057e7]/15"
                  />
                  <button
                    type="button"
                    disabled={pairingCodeDigits(pairingCode).length !== 8 || pairingCodeBusy}
                    onClick={() => void connectByCode()}
                    className="flex min-w-24 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0d1b2e] px-4 text-sm font-black text-white disabled:opacity-40"
                  >
                    {pairingCodeBusy ? <Loader2 size={17} className="animate-spin" /> : <Wifi size={17} />}
                    Conectar
                  </button>
                </div>
                <p className="mt-2 text-xs leading-5 text-[#5a6a82]">Digite os 8 números mostrados abaixo do QR no computador.</p>
              </div>
            </div>
          </section>

          <div className="rounded-2xl border border-[#0057e7]/15 bg-[#eef5ff] px-4 py-3 text-xs leading-5 text-[#5a6a82]">
            <p className="font-black text-[#0057e7]">Union Captura · acesso rápido</p>
            <p className="mt-1">Instale o atalho para abrir diretamente esta tela. Ele serve para todos os QR Codes de Usar celular, sem abrir o painel do CRM.</p>
            {!isInstalled && (canInstall ? (
              <button type="button" onClick={() => void installCaptureApp()} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0057e7] px-4 text-sm font-black text-white">
                <Download size={17} /> Instalar Union Captura
              </button>
            ) : (
              <p className="mt-2 text-xs"><strong>Android:</strong> menu do navegador → Instalar app ou Adicionar à tela inicial. <strong>iPhone:</strong> Compartilhar → Adicionar à Tela de Início.</p>
            ))}
          </div>
        </main>
      </div>
    );
  }

  if (captureContext === "invoice") {
    // Sessão de nota fiscal: somente leitura (por foto) de QR Code, código de barras ou número da chave, enviada ao computador que abriu a OS.
    const readInvoice = async (text: string) => {
      const scan = parseFiscalScan(text);
      if (!scan.ok) return { accepted: false, message: fiscalScanErrorMessage(scan.reason) };
      if (!pairing) return { accepted: false, message: "A conexão com o computador expirou. Abra Usar celular novamente na OS." };
      try {
        await sendDeviceCaptureSerial(pairing.sessionId, pairing.token, scan.officialUrl || scan.key);
        setInvoiceSent(`${scan.documentKind === "nfe" ? "NF-e" : "NFC-e"} de ${scan.uf} lida e enviada ao computador.`);
        return { accepted: true, message: `${scan.documentKind === "nfe" ? "NF-e" : "NFC-e"} de ${scan.uf} lida. Já enviei para o computador, que vai consultar a nota.` };
      } catch (error) {
        return { accepted: false, message: error instanceof Error ? error.message : "Não foi possível enviar a leitura ao computador." };
      }
    };
    return (
      <div className="min-h-dvh bg-[#f5f7fa] pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <header className="border-b border-white/10 bg-[#0d1b2e] px-4 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] text-white">
          <div className="mx-auto flex max-w-lg items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0057e7]"><ScanLine size={20} /></span>
            <div className="min-w-0"><p className="text-sm font-black">Union World • Nota fiscal</p><p className="text-[11px] text-white/70">Fotografe o QR Code, o código de barras ou a chave da nota</p></div>
          </div>
        </header>
        <main className="mx-auto max-w-lg space-y-4 p-4">
          {connectionInterrupted && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">Reconectando ao computador.</div>}
          <section className="rounded-2xl border border-[#0d1b2e]/8 bg-white p-4 shadow-sm">
            <FiscalCodeScanner key={invoiceScanRound} cancelLabel="" doneLabel="Ler outra nota" onRead={readInvoice} onClose={() => { setInvoiceScanRound(round => round + 1); setInvoiceSent(""); }} />
            {invoiceSent && <p className="mt-3 text-xs font-semibold text-emerald-700">{invoiceSent} Use Ler outra nota para continuar.</p>}
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#f5f7fa] pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#0d1b2e] px-4 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] text-white shadow-lg">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0057e7]"><Smartphone size={20} /></span>
            <div className="min-w-0"><p className="text-sm font-black">Union World • {captureContext === "whatsapp" ? "WhatsApp" : captureContext === "customer_request" ? "Pedido avulso" : captureContext === "quote" ? "Fotos dos serviços" : captureContext === "registration" ? "Foto do cadastro" : captureContext === "product" ? "Cadastro de produto" : "Captura da OS"}</p><p className="mt-0.5 text-xs text-white/65">Celular conectado ao computador</p></div>
          </div>
          <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-black ${connectionInterrupted ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"}`}>{connectionInterrupted ? <WifiOff size={12}/> : <Wifi size={12}/>} {connectionInterrupted ? "RECONECTANDO" : "CONECTADO"}</span>
        </div>
      </header>

      <main className="mx-auto max-w-lg space-y-4 p-4">
        <MobilePendingFiles files={unconfirmedFiles} onClear={()=>setUnconfirmedFiles([])}/>
        <div className="rounded-2xl border border-[#0d1b2e]/8 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div><p className="text-xs font-black uppercase tracking-wider text-[#5a6a82]">Sessão ativa</p><p className="mt-1 text-sm font-bold text-[#0d1b2e]">{photoCount} de {captureContext === "quote" ? 20 : captureContext === "product" ? 4 : 5} fotos enviadas</p></div>
            {expiryLabel && <div className="text-right"><p className="text-[10px] font-bold uppercase text-[#5a6a82]">Expira</p><p className="text-sm font-black text-[#0d1b2e]">{expiryLabel}</p></div>}
          </div>
        </div>

        {notice && <div role={notice.type === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm font-bold ${notice.type === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>{notice.text}</div>}

        {connectionInterrupted && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">Reconectando. Sua foto pendente será mantida.</div>}
        {retryUpload && !uploadingKind && <section className="space-y-3 rounded-2xl border border-amber-200 bg-white p-4"><p className="text-sm font-bold">Foto pendente de envio</p><p className="text-xs">A foto foi mantida no celular. Tente novamente para o mesmo destino.</p>{retryUrl && <img src={retryUrl} alt="Foto pendente" className="max-h-40 w-full object-contain"/>}<div className="flex gap-2"><button type="button" onClick={()=>setRetryUpload(null)} className="min-h-11 flex-1 rounded-xl border text-sm font-bold">Descartar</button><button type="button" onClick={()=>void uploadPhoto(retryUpload.kind,retryUpload.file,retryUpload.uploadId,retryUpload.targetId)} className="min-h-11 flex-1 rounded-xl bg-[#0057e7] text-sm font-bold text-white">Tentar novamente</button></div></section>}
        {captureContext !== "whatsapp" && captureContext !== "registration" && captureContext !== "quote" && captureContext !== "customer_request" && <section className="overflow-hidden rounded-2xl border border-[#0d1b2e]/8 bg-white shadow-sm">
          <div className="border-b border-[#0d1b2e]/8 p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e8eef8] text-[#0057e7]"><ScanLine size={18} /></span>
              <div><h2 className="text-sm font-black text-[#0d1b2e]">{captureContext === "product" ? "Código do produto" : "Número de série"}</h2><p className="text-xs text-[#5a6a82]">Fotografe o código de barras ou QR da etiqueta.</p></div>
            </div>
          </div>
          <div className="space-y-3 p-4">
            <button
              type="button"
              disabled={serialPhotoReading || serialSending}
              onClick={() => serialCaptureInputRef.current?.click()}
              className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#0057e7] px-4 text-sm font-black text-white active:bg-[#0046c0] disabled:opacity-50"
            >
              {serialPhotoReading ? <Loader2 size={20} className="animate-spin" /> : <Camera size={20} />}
              {serialPhotoReading ? "Lendo foto..." : captureContext === "product" ? "Escanear código do produto" : "Fotografar código de série"}
            </button>
            <p className="rounded-xl bg-[#f8fafc] px-3 py-2.5 text-center text-[11px] leading-4 text-[#5a6a82]">A câmera padrão do celular será aberta. Foque a etiqueta, tire a foto e confirme; a leitura será feita depois que você voltar para esta tela.</p>
            <input
              ref={serialCaptureInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={event => {
                const file = event.target.files?.[0];
                event.currentTarget.value = "";
                void readSerialPhoto(file);
              }}
            />
            <div className="flex gap-2">
              <input value={serial} onChange={event => setSerial(event.target.value)} placeholder={captureContext === "product" ? "Ou digite o código" : "Ou digite a série"} autoCapitalize="characters" className="min-w-0 flex-1 rounded-xl border border-[#0d1b2e]/15 bg-white px-3 py-3 text-sm font-bold text-[#0d1b2e] outline-none focus:border-[#0057e7] focus:ring-2 focus:ring-[#0057e7]/15" />
              <button type="button" disabled={!serial.trim() || serialSending || serialPhotoReading} onClick={() => void sendSerial()} aria-label="Enviar série para o computador" className="flex w-12 shrink-0 items-center justify-center rounded-xl bg-[#0d1b2e] text-white disabled:opacity-40">{serialSending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}</button>
            </div>
          </div>
        </section>}

        {captureContext==="whatsapp" ? <section className="space-y-3 rounded-2xl border border-[#0d1b2e]/8 bg-white p-4">
          <h2 className="text-sm font-black text-[#0d1b2e]">Enviar para a conversa no computador</h2>
          <p className="text-xs text-[#5a6a82]">As mídias e a localização serão recebidas no computador para revisão. Nada é enviado diretamente ao cliente.</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={Boolean(uploadingKind||retryUpload||connectionInterrupted)||photoCount>=5} onClick={()=>whatsappCameraRef.current?.click()} className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-[#0057e7] px-2 text-sm font-bold text-white disabled:opacity-45"><Camera size={19}/> Tirar foto</button>
            <button type="button" disabled={Boolean(uploadingKind||retryUpload||connectionInterrupted)||videoCount>=MAX_ORDER_VIDEOS} onClick={()=>whatsappVideoRef.current?.click()} className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/15 px-2 text-sm font-bold disabled:opacity-45"><Video size={19}/> Gravar vídeo</button>
            <button type="button" disabled={Boolean(uploadingKind||retryUpload||connectionInterrupted)||(photoCount>=5&&videoCount>=MAX_ORDER_VIDEOS)} onClick={()=>whatsappGalleryRef.current?.click()} className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/15 px-2 text-sm font-bold disabled:opacity-45"><ImagePlus size={19}/> Galeria</button>
            <button type="button" disabled={locating||connectionInterrupted||!navigator.geolocation} onClick={shareWhatsAppLocation} className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/15 px-2 text-sm font-bold disabled:opacity-45">{locating?<Loader2 size={19} className="animate-spin"/>:<MapPin size={19}/>} Localização</button>
          </div>
          <input ref={whatsappCameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";void uploadPhoto("equipment",file);}}/>
          <input ref={whatsappVideoRef} type="file" accept="video/mp4" capture="environment" className="hidden" onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";void uploadPhoto("equipment",file);}}/>
          <input ref={whatsappGalleryRef} type="file" accept="image/*,video/mp4" className="hidden" onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";void uploadPhoto("equipment",file);}}/>
          {uploadingKind && <p role="status" className="flex items-center gap-2 text-sm font-bold text-[#0057e7]"><Loader2 size={16} className="animate-spin"/> Enviando ao computador...</p>}
          <p className="text-xs text-[#5a6a82]">{photoCount}/5 fotos · {videoCount}/{MAX_ORDER_VIDEOS} vídeos (até 25 MB cada)</p>
        </section> : captureContext==="quote" ? <section className="space-y-3 rounded-2xl border border-[#0d1b2e]/8 bg-white p-4">
          <h2 className="text-sm font-black text-[#0d1b2e]">Selecione o serviço do orçamento</h2>
          <div className="grid gap-3">{quoteTargets.map(target=>{
            const photos=quotePhotos.filter(photo=>photo.quote_item_id===target.id);
            const selected=quoteItemId===target.id;
            return <article key={target.id} className={`min-w-0 space-y-2 rounded-xl border p-3 ${selected?"border-[#0057e7] bg-blue-50/40":"border-[#0d1b2e]/15"}`}>
              <button type="button" disabled={uploadingKind!==null} aria-pressed={selected} onClick={()=>setQuoteItemId(target.id)} className="flex w-full items-center justify-between gap-2 text-left text-sm font-semibold text-[#0d1b2e]"><span>{target.label}</span>{selected&&<CheckCircle2 size={16} className="shrink-0 text-[#0057e7]"/>}</button>
              {selected&&<div className="flex items-center gap-2">
                <button type="button" disabled={uploadingKind!==null||photoCount>=20} onClick={()=>quoteCameraRef.current?.click()} className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-[#0057e7]/25 text-xs font-bold text-[#0057e7] disabled:opacity-45"><Camera size={16}/> Fotografar</button>
                <button type="button" disabled={uploadingKind!==null||photoCount>=20} onClick={()=>quoteGalleryRef.current?.click()} className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-[#0057e7]/25 text-xs font-bold text-[#0057e7] disabled:opacity-45"><ImagePlus size={16}/> Selecionar</button>
              </div>}
              <div className="flex flex-wrap items-start gap-2">
                {photos.map(photo=><div key={photo.id} className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-[#0d1b2e]/15 bg-white">
                  <button type="button" className="block h-20 w-full" aria-label="Visualizar foto do serviço" onClick={()=>setViewQuotePhoto(photo)}><img src={photo.url} alt={photo.file_name} className="h-full w-full object-contain"/></button>
                  <div className="flex min-h-7 items-center justify-between gap-1 px-1.5 text-[9px] font-semibold text-[#5a6a82]">
                    {photo.state==="received"?<span className="inline-flex items-center gap-0.5 text-emerald-700"><CheckCircle2 size={11}/> Enviada</span>:<span className="inline-flex items-center gap-0.5"><Loader2 size={11} className="animate-spin"/>{photo.state==="removing"?"Removendo":"Enviando"}</span>}
                    {quoteCanRemove&&photo.state==="received"&&<button type="button" aria-label="Remover foto do orçamento" disabled={removingQuotePhoto!==null} onClick={()=>void removeCapturePhoto(photo)} className="rounded p-1 text-red-600 disabled:opacity-50">{removingQuotePhoto===photo.id?<Loader2 size={13} className="animate-spin"/>:<Trash2 size={13}/>}</button>}
                  </div>
                  {photo.remove_error&&<p role="alert" className="px-1 pb-1 text-[9px] text-red-700">Falha ao remover. Tente novamente.</p>}
                </div>)}
                {selected&&uploadingKind&&<div role="status" className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-lg border border-[#0d1b2e]/15 bg-white text-[10px] font-bold text-[#0057e7]"><Loader2 size={19} className="animate-spin"/> Enviando...</div>}
              </div>
              {!photos.length&&!(selected&&uploadingKind)&&<p className="text-xs text-[#5a6a82]">Nenhuma foto enviada.</p>}
            </article>;
          })}</div>
          <input ref={quoteCameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";void uploadPhoto("equipment",file);}}/>
          <input ref={quoteGalleryRef} type="file" accept="image/*" className="hidden" onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";void uploadPhoto("equipment",file);}}/>

        </section> : <section className="rounded-2xl border border-[#0d1b2e]/8 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eef5ff] text-[#0057e7]"><Camera size={18}/></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-black text-[#0d1b2e]">{captureContext === "customer_request" ? "Fotos do pedido" : captureContext === "registration" ? "Foto do cadastro" : captureContext === "product" ? "Foto da capa" : "Registros do sintoma"}</h2>
              <p className="text-xs text-[#5a6a82]">{captureContext === "customer_request" ? "Envie fotos para anexar ao pedido no computador." : captureContext === "registration" ? "A foto enviada aparece no formulário do computador." : captureContext === "product" ? "Envie ou substitua apenas a foto principal do produto." : "As fotos e os vídeos aparecem automaticamente na OS do computador."}</p>
            </div>
          </div>
          {captureContext !== "order" ? <>
            <p aria-live="polite" className="mt-3 text-center text-xs font-bold text-[#5a6a82]">{photoCount} de {captureContext === "registration" || captureContext === "customer_request" ? 5 : 4} fotos enviadas</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={uploadingKind !== null || (captureContext === "registration" || captureContext === "customer_request" ? photoCount >= 5 : photoCount >= 4 && !hasCover)}
                onClick={() => labelInputRef.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#0057e7]/25 bg-[#eef5ff] px-3 text-sm font-black text-[#0057e7] disabled:opacity-45">
                {uploadingKind === "label" ? <Loader2 size={18} className="animate-spin"/> : <Camera size={18}/>} Câmera
              </button>
              <button type="button" disabled={uploadingKind !== null || (captureContext === "registration" || captureContext === "customer_request" ? photoCount >= 5 : photoCount >= 4 && !hasCover)}
                onClick={() => coverGalleryInputRef.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/10 bg-white px-3 text-sm font-black text-[#0d1b2e] disabled:opacity-45">
                {uploadingKind === "label" ? <Loader2 size={18} className="animate-spin"/> : <ImagePlus size={18}/>} Galeria
              </button>
            </div>
            {captureContext === "product" && photoCount >= 4 && !hasCover && <p className="mt-3 text-center text-xs text-amber-700">Remova uma foto no computador para liberar espaço.</p>}
            <input ref={labelInputRef} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; void uploadPhoto("label", file); }}/>
            <input ref={coverGalleryInputRef} type="file" accept="image/*" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; void uploadPhoto("label", file); }}/>
          </> : <>
            <div className="mt-4 grid gap-3">
              <button type="button" disabled={photoCount >= 5 || uploadingKind !== null || pendingPhoto !== null} onClick={() => labelInputRef.current?.click()}
                className="flex min-h-16 items-center justify-between gap-3 rounded-xl border border-[#0057e7]/25 bg-[#eef5ff] px-4 text-left disabled:opacity-45">
                <span><span className="block text-sm font-black text-[#0057e7]">Foto da etiqueta</span><span className="mt-0.5 block text-xs text-[#5a6a82]">Identificação, modelo e dados técnicos</span></span>
                {uploadingKind === "label" ? <Loader2 className="shrink-0 animate-spin text-[#0057e7]" size={20}/> : <Camera className="shrink-0 text-[#0057e7]" size={20}/>}
              </button>
              <button type="button" disabled={photoCount >= 5 || uploadingKind !== null || pendingPhoto !== null} onClick={() => equipmentInputRef.current?.click()}
                className="flex min-h-16 items-center justify-between gap-3 rounded-xl border border-[#0d1b2e]/10 bg-white px-4 text-left disabled:opacity-45">
                <span><span className="block text-sm font-black text-[#0d1b2e]">Fotografar sintoma</span><span className="mt-0.5 block text-xs text-[#5a6a82]">Sintoma apresentado ou parte afetada</span></span>
                {uploadingKind === "equipment" ? <Loader2 className="shrink-0 animate-spin text-[#0057e7]" size={20}/> : <ImagePlus className="shrink-0 text-[#5a6a82]" size={20}/>}
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={videoCount >= MAX_ORDER_VIDEOS || uploadingKind !== null || pendingPhoto !== null} onClick={() => videoCameraInputRef.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#0057e7]/25 bg-[#eef5ff] px-2 text-sm font-black text-[#0057e7] disabled:opacity-45">
                <Video size={18} className="shrink-0"/> Gravar vídeo
              </button>
              <button type="button" disabled={videoCount >= MAX_ORDER_VIDEOS || uploadingKind !== null || pendingPhoto !== null} onClick={() => videoInputRef.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/10 bg-white px-2 text-sm font-black text-[#0d1b2e] disabled:opacity-45">
                <ImagePlus size={18} className="shrink-0"/> Selecionar vídeo
              </button>
            </div>
            <p aria-live="polite" className="mt-2 text-center text-xs text-[#5a6a82]">{videoCount} de {MAX_ORDER_VIDEOS} vídeos · até 50 MB cada</p>
            <input ref={videoCameraInputRef} type="file" accept="video/*" capture="environment" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; sendOrderVideo(file); }}/>
            <input ref={videoInputRef} type="file" accept="video/*" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; sendOrderVideo(file); }}/>
            {photoCount >= 5 && <div className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-700"><CheckCircle2 size={16}/> Limite de 5 fotos atingido.</div>}
            <input ref={labelInputRef} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; previewOrderPhoto("label", file); }}/>
            <input ref={equipmentInputRef} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ""; previewOrderPhoto("equipment", file); }}/>
            {pendingPhoto && (
              <div ref={photoPreviewRef} className="mt-4 space-y-3 rounded-xl border border-[#0057e7]/20 bg-[#f8fafc] p-3">
                <h3 className="text-sm font-black text-[#0d1b2e]">Revisar foto {pendingPhoto.kind === "label" ? "da etiqueta" : "do sintoma"}</h3>
                <div className="mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-xl bg-[#0d1b2e]">
                  {previewUrl && <img src={previewUrl} alt="Prévia da foto" className="h-full w-full object-contain" style={{ transform: `rotate(${photoRotation}deg)` }} />}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={uploadingKind !== null} onClick={() => setPhotoRotation(value => (value + 270) % 360)} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/15 bg-white px-2 text-xs font-black text-[#0d1b2e] disabled:opacity-45"><RotateCcw size={18}/> Girar à esquerda</button>
                  <button type="button" disabled={uploadingKind !== null} onClick={() => setPhotoRotation(value => (value + 90) % 360)} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/15 bg-white px-2 text-xs font-black text-[#0d1b2e] disabled:opacity-45"><RotateCw size={18}/> Girar à direita</button>
                </div>
                {notice?.type === "error" && <p role="alert" className="text-xs font-bold text-red-700">{notice.text}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={uploadingKind !== null} onClick={() => { setPendingPhoto(null); setPhotoRotation(0); setNotice(null); }} className="min-h-12 rounded-xl border border-[#0d1b2e]/15 bg-white px-3 text-sm font-black text-[#0d1b2e] disabled:opacity-45">Descartar</button>
                  <button type="button" disabled={!previewUrl || uploadingKind !== null} onClick={() => void confirmOrderPhoto()} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#0057e7] px-3 text-sm font-black text-white disabled:opacity-45">{uploadingKind !== null ? <Loader2 size={17} className="animate-spin"/> : <CheckCircle2 size={17}/>} {uploadingKind !== null ? "Enviando..." : "Salvar foto"}</button>
                </div>
              </div>
            )}
          </>}
        </section>}

        {captureContext !== "quote" && capturePhotos.length>0 && <section className="space-y-3 rounded-2xl border border-[#0d1b2e]/8 bg-white p-4">
          <h2 className="text-sm font-black text-[#0d1b2e]">Fotos e vídeos enviados nesta sessão</h2>
          <div className="flex flex-wrap items-start gap-2">{capturePhotos.map(photo=><div key={photo.id} className="w-24 shrink-0 overflow-hidden rounded-lg border border-[#0d1b2e]/15 bg-white">
            <button type="button" className="block h-20 w-full" aria-label={isVideoMime(photo.mime_type)?"Reproduzir vídeo enviado":"Visualizar foto enviada"} onClick={()=>setViewQuotePhoto(photo)}>{isVideoMime(photo.mime_type)?<span className="relative flex h-full w-full items-center justify-center bg-slate-900 text-white"><Video size={26} aria-hidden="true"/><span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 text-[9px]">{photo.file_name}</span></span>:<img src={photo.url} alt={photo.file_name} className="h-full w-full object-contain"/>}</button>
            <div className="flex min-h-7 items-center justify-between gap-1 px-1.5 text-[9px] font-semibold text-[#5a6a82]">
              {photo.state==="received"?<span className="inline-flex items-center gap-0.5 text-emerald-700"><CheckCircle2 size={11}/> Enviada</span>:<span className="inline-flex items-center gap-0.5"><Loader2 size={11} className="animate-spin"/>{photo.state==="removing"?"Removendo":"Enviando"}</span>}
              {captureCanRemove&&photo.state==="received"&&<button type="button" aria-label="Remover foto enviada" disabled={removingQuotePhoto!==null} onClick={()=>void removeCapturePhoto(photo)} className="rounded p-1 text-red-600 disabled:opacity-50">{removingQuotePhoto===photo.id?<Loader2 size={13} className="animate-spin"/>:<Trash2 size={13}/>}</button>}
            </div>
            {photo.remove_error&&<p role="alert" className="px-1 pb-1 text-[9px] text-red-700">{photo.remove_error}</p>}
          </div>)}</div>
        </section>}
        {viewQuotePhoto&&<div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/90 p-4" onClick={()=>setViewQuotePhoto(null)}>
          {isVideoMime(viewQuotePhoto.mime_type)?<video src={viewQuotePhoto.url} controls playsInline preload="metadata" aria-label={viewQuotePhoto.file_name} className="max-h-[80dvh] max-w-full" onClick={event=>event.stopPropagation()}/>:<img src={viewQuotePhoto.url} alt={viewQuotePhoto.file_name} className="max-h-[80dvh] max-w-full object-contain" onClick={event=>event.stopPropagation()}/>}
          <div className="flex items-center gap-2" onClick={event=>event.stopPropagation()}>
            {(captureContext==="quote"?quoteCanRemove:captureCanRemove)&&(captureContext==="quote"?quotePhotos:capturePhotos).some(photo=>photo.id===viewQuotePhoto.id&&photo.state==="received")&&<button type="button" disabled={removingQuotePhoto!==null} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50" onClick={()=>void removeCapturePhoto(viewQuotePhoto)}>{removingQuotePhoto===viewQuotePhoto.id?<Loader2 size={16} className="animate-spin"/>:<Trash2 size={16}/>} Remover</button>}
            <button type="button" className="rounded-lg bg-white px-4 py-2 text-sm font-bold text-[#0d1b2e]" onClick={()=>setViewQuotePhoto(null)}><X size={14} className="inline-block mr-1 align-middle" aria-hidden="true"/>Fechar</button>
          </div>
        </div>}
        {captureContext === "order" && <MobileEntryChecklist sessionId={pairing.sessionId} token={pairing.token} onUnconfirmedFiles={keepUnconfirmedFiles} />}

        <button type="button" onClick={disconnectDevice} disabled={uploadingKind !== null} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#0d1b2e]/15 bg-white px-4 text-sm font-black text-[#0d1b2e]"><Unplug size={17} /> {captureContext === "whatsapp" || captureContext === "registration" || captureContext === "customer_request" ? "Desconectar" : captureContext === "product" ? "Desconectar e conectar outro produto" : "Desconectar e conectar outra OS"}</button>
        <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-[#5a6a82]"><WifiOff size={12} /> A conexão também encerra automaticamente quando o QR/código expirar ou o PC fechar a sessão.</div>
      </main>
    </div>
  );
}

