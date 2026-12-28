import { AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { UniChatPanel, type UniScreen } from "./UniChatPanel";

/** Janela do Uni: usa a altura disponível e tem um único cabeçalho, o do próprio painel. */
export const UNI_DIALOG_CLASS="h-[min(48rem,calc(100dvh-1.5rem))] w-[min(64rem,calc(100vw-1.5rem))] max-w-none";
export const UNI_DIALOG_BODY_CLASS="flex !overflow-hidden !p-0";

/** Acesso global: abre o Uni sobre a tela atual, levando apenas qual tela e registro estão abertos. */
export function UniDrawer({organizationId,orderId,screen,onClose}:{organizationId:string;orderId?:string;screen:UniScreen;onClose:()=>void}){
 return <AdminDialog open onClose={onClose} title={orderId?"Uni · OS aberta":"Uni"} hideHeader className={UNI_DIALOG_CLASS} bodyClassName={UNI_DIALOG_BODY_CLASS}>
  <UniChatPanel key={organizationId+":"+(orderId||"")} organizationId={organizationId} orderId={orderId} screen={screen} onClose={onClose} inDialog/>
 </AdminDialog>;
}
