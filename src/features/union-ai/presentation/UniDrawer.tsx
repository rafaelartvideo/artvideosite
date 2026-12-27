import { AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { UniChatPanel, type UniScreen } from "./UniChatPanel";

/** Acesso global: abre o Uni sobre a tela atual, levando apenas qual tela e registro estão abertos. */
export function UniDrawer({organizationId,orderId,screen,onClose}:{organizationId:string;orderId?:string;screen:UniScreen;onClose:()=>void}){
 return <AdminDialog open onClose={onClose} title={orderId?"Uni · OS aberta":"Uni"} className="max-w-3xl">
  <UniChatPanel key={organizationId+":"+(orderId||"")} organizationId={organizationId} orderId={orderId} screen={screen}/>
 </AdminDialog>;
}
