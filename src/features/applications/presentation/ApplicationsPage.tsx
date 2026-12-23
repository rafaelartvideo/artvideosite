import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Download, ExternalLink, History, Monitor, QrCode, RefreshCw, Smartphone, Truck, Video } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminCard, AdminDialog, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { APPLICATION_CATALOG, applicationDownloadUrl, applicationReleaseUrl, fetchApplicationRelease, type ApplicationDefinition } from "../domain/application-catalog";

type Section = "installation" | "videos" | "versions";
const sections = [
  { id: "installation", label: "Instalação", Icon: BookOpen },
  { id: "videos", label: "Vídeos", Icon: Video },
  { id: "versions", label: "Versões", Icon: History },
] as const;
const formatSize = (size: number) => (size / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " MB";
const formatDate = (date: string) => new Date(date).toLocaleDateString("pt-BR");

function ApplicationCard({ app }: { app: ApplicationDefinition }) {
  const [section, setSection] = useState<Section | null>(null);
  const release = useQuery({
    queryKey: ["official-application-release", app.releaseTag],
    queryFn: ({ signal }) => fetchApplicationRelease(app, signal),
    staleTime: 15 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const downloadUrl = applicationDownloadUrl(app);
  const download = () => { window.location.assign(downloadUrl); };
  const current = release.data?.current;
  const Icon = app.id === "union-motorista" ? Truck : app.platform === "Windows" ? Monitor : Smartphone;
  const mobile = app.platform === "Android";
  const versionStatus = current
    ? "Versão " + current.version + " · Build " + current.build + " · " + formatSize(release.data!.downloadSize)
    : release.isPending ? "Consultando versão publicada..." : "Versão indisponível no momento";
  return <>
    <AdminCard className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary"><Icon size={28} aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">{app.name}</h2>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">{app.platform}</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{app.description}</p>
          {app.preview && <p role="note" className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">{app.preview.notice}</p>}
        </div>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2" role="status">
        <span className="text-xs font-medium text-muted-foreground">{versionStatus}</span>
        {release.isError && <AdminButton size="sm" variant="tertiary" ariaLabel="Consultar versão novamente" onClick={() => void release.refetch()}><RefreshCw size={14} /></AdminButton>}
      </div>
      <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-3">
        <AdminButton onClick={download}><Download size={16} /> Baixar aplicativo</AdminButton>
        <AdminButton variant="secondary" onClick={() => setSection("installation")}><BookOpen size={16} /> Tutorial</AdminButton>
        {mobile && <AdminButton variant="secondary" ariaLabel="QR Code para baixar no celular" onClick={() => setSection("installation")}><QrCode size={16} /></AdminButton>}
        <AdminButton variant="secondary" ariaLabel="Histórico de versões" onClick={() => setSection("versions")}><History size={16} /></AdminButton>
      </div>
    </AdminCard>
    {section && <AdminDialog open title={app.name} onClose={() => setSection(null)} className="!max-w-[820px]" bodyClassName="space-y-4" footer={<div className="flex w-full flex-wrap justify-end gap-2"><AdminButton variant="secondary" onClick={() => setSection(null)}>Fechar</AdminButton><AdminButton onClick={download}><Download size={16} /> Baixar aplicativo</AdminButton></div>}>
      <AdminSubsectionTabs<Section> ariaLabel="Informações do aplicativo" value={section} items={sections} onChange={setSection} />
      {section === "installation" && <div className={"grid min-w-0 gap-5" + (mobile ? " md:grid-cols-[minmax(0,1fr)_180px]" : "")}>
        <div className="min-w-0 space-y-4">
          <section>
            <h3 className="mb-2 text-sm font-semibold">Requisitos</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{app.requirements.map(item => <li key={item}>{item}</li>)}</ul>
          </section>
          <ol className="space-y-3">{app.tutorial.map((step, index) => <li key={step.title} className="flex gap-3 border-t border-border pt-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{index + 1}</span>
            <div className="min-w-0"><h3 className="text-sm font-semibold">{step.title}</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.text}</p></div>
          </li>)}</ol>
        </div>
        {mobile && <aside className="flex flex-col items-center gap-2 self-start rounded-lg border border-border p-3 text-center">
          <h3 className="text-sm font-semibold">Baixar no celular</h3>
          <div className="rounded-md bg-white p-2"><QRCodeSVG value={downloadUrl} size={144} level="M" bgColor="#ffffff" fgColor="#0f172a" title={"QR Code para baixar " + app.name} /></div>
          <p className="text-xs text-muted-foreground">Leia com a câmera do Android.</p>
        </aside>}
      </div>}
      {section === "videos" && (app.videos.length ? <div className="divide-y divide-border">{app.videos.map(video => <a key={video.url} href={video.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 py-3 text-sm font-semibold text-primary"><Video size={16} />{video.title}<ExternalLink size={14} /></a>)}</div> : <div className="py-8 text-center text-sm text-muted-foreground"><Video size={26} aria-hidden="true" className="mx-auto mb-2" />Nenhum tutorial em vídeo publicado ainda.</div>)}
      {section === "versions" && <section className="space-y-3">
        {release.isPending ? <p role="status" className="py-6 text-center text-sm text-muted-foreground">Consultando versões...</p> : release.isError && !release.data ? <div role="alert" className="space-y-2 py-6 text-center text-sm text-muted-foreground"><p>Não foi possível consultar o histórico de versões.</p><AdminButton variant="secondary" onClick={() => void release.refetch()}>Tentar novamente</AdminButton></div> : <div className="space-y-3">{!!release.data?.notes.length && <div className="rounded-lg border border-border p-3 text-sm"><p className="mb-1 font-semibold">Novidades da versão atual</p><ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">{release.data.notes.map(note => <li key={note}>{note}</li>)}</ul></div>}<div className="overflow-x-auto"><table className="w-full min-w-[350px] text-sm"><thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="p-2">Versão</th><th className="p-2">Build</th><th className="p-2">Data</th><th className="p-2 text-right">Tamanho</th></tr></thead><tbody>{release.data?.history.map(item => <tr key={item.build} className="border-b border-border"><td className="p-2 font-semibold">{item.version}{item.build === current?.build && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">Atual</span>}</td><td className="p-2">{item.build}</td><td className="p-2 whitespace-nowrap">{formatDate(item.publishedAt)}</td><td className="p-2 text-right whitespace-nowrap">{formatSize(item.size)}</td></tr>)}</tbody></table></div></div>}
        <a href={applicationReleaseUrl(app)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-primary"><ExternalLink size={14} /> Ver publicação oficial e arquivos de verificação</a>
      </section>}
    </AdminDialog>}
  </>;
}
export function ApplicationsPage() {
  const { activeOrganizationId, hasPermission } = useAuth();
  if (!activeOrganizationId || !hasPermission("applications.view")) return <p className="py-8 text-center text-sm text-muted-foreground">Sem permissão para acessar Aplicativos.</p>;
  return <div className="min-w-0 space-y-4">
    <PageHeader title="Aplicativos" subtitle="Baixe os aplicativos oficiais do Union World e consulte os tutoriais de instalação." />
    <div className="grid min-w-0 gap-4 xl:grid-cols-2 2xl:grid-cols-3">{APPLICATION_CATALOG.map(app => <ApplicationCard key={app.id} app={app} />)}</div>
  </div>;
}
