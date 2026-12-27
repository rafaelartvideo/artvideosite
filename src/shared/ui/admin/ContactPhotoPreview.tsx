import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const MediaViewer = lazy(() => import("@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer").then(module => ({ default: module.UnionWhatsAppMediaViewer })));

/** Only real, loaded photos are actionable. Reuse the URL already authorized by the owning module. */
export function ContactPhotoPreview({ url, name, className = "", children }: {
  url?: string | null;
  name: string;
  className?: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const [viewerDocument,setViewerDocument]=useState<Document|null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => { setOpened(null); }, [url, name]);
  const active = Boolean(url && loaded === url);
  const label = "Ampliar foto de " + name;
  return <>
    <span className={"relative " + className}
      onLoadCapture={event => { if (url && (event.target as HTMLImageElement).tagName === "IMG" && (event.target as HTMLImageElement).naturalWidth > 0) setLoaded(url); }}
      onErrorCapture={() => setLoaded(null)}>
      {children}
      {active && <button type="button" className="absolute inset-0 cursor-zoom-in rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        title={label} aria-label={label} onClick={event => { event.stopPropagation(); setViewerDocument(event.currentTarget.ownerDocument); setOpened(url!); }}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }}/>}
    </span>
    {opened && opened === url && createPortal(
      <div className="pointer-events-auto" onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
        <Suspense fallback={<div role="status" className="fixed inset-0 z-[200] grid place-items-center bg-black/55"><button type="button" className="rounded-lg bg-card px-4 py-2 text-sm text-foreground" onClick={() => setOpened(null)}>Carregando foto… Fechar</button></div>}>
          <MediaViewer url={opened} type="image" name={"Foto - " + name} onClose={() => setOpened(null)} />
        </Suspense>
      </div>, (viewerDocument||document).body)}
  </>;
}
