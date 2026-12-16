import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {AdminDialog,AdminButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect} from "@/shared/ui/admin/AdminFormControls";
import {LoadingState} from "@/shared/ui/admin/AdminFeedback";
import {useAuth} from "@/lib/auth";
import {listProductVariations} from "@/features/products/infrastructure/product-variations.repository";
import {inventoryLabelSeed} from "../domain/inventory-label";
import {PrintCenterPage} from "./PrintCenterPage";

export function InventoryLabelDialog({organizationId,product,products,onClose}:{organizationId:string;product:any;products:any[];onClose:()=>void}){
 const {activeOrganizationId,hasPermission,hasModule}=useAuth();
 const allowed=activeOrganizationId===organizationId&&hasModule("documents")&&hasPermission("documents.print");
 const [selectedId,setSelectedId]=useState(String(product.id));
 const family=useQuery({queryKey:["products","print-variation-family",organizationId,product.id],queryFn:()=>listProductVariations(organizationId,String(product.id)),enabled:allowed,staleTime:0,retry:false,refetchOnWindowFocus:false});
 const members=family.data||[];
 const selected=members.find(v=>v.product_id===selectedId);
 const catalogProduct=products.find(p=>String(p.id)===selectedId);
 // A sibling missing from the loaded catalog can still use its own SKU/GTIN from the authorized family RPC; never inherit the parent's code.
 const record=selected?{...(catalogProduct||{}),name:selected.name,sku:selected.sku||catalogProduct?.inventory?.sku||"",barcode:selected.barcode||""}:selectedId===String(product.id)?product:null;
 const seed=record?inventoryLabelSeed(record,selected?.variation_label||""):null;
 return <AdminDialog open onClose={onClose} title="Imprimir etiqueta do estoque" description={product.name} className="!max-w-[1040px]" bodyClassName="max-h-[75dvh] overflow-y-auto">
  {!allowed?<p className="p-4 text-center text-sm text-muted-foreground">Sem permissão de impressão nesta empresa.</p>:family.isPending?<LoadingState text="Consultando variações do produto..."/>:family.isError?<div className="space-y-3 p-4 text-center"><p className="text-sm text-destructive">Não foi possível consultar as variantes. Tente novamente antes de imprimir.</p><AdminButton variant="secondary" onClick={()=>void family.refetch()}>Tentar novamente</AdminButton></div>:<>
  {members.length>1&&<div className="mb-4"><label className="mb-1 block text-xs font-semibold">Produto / variante</label><AdminSelect value={selectedId} onValueChange={setSelectedId} options={members.map(v=>({value:v.product_id,label:(v.is_parent?"Principal":v.variation_label||v.name)+" · "+(v.sku||"Sem SKU")+(v.is_active?"":" · Inativo")}))}/></div>}
  {!seed?.values.sku?<p className="p-4 text-center text-sm text-muted-foreground">Este item não possui SKU. Complete o cadastro para imprimir uma etiqueta identificável.</p>:<PrintCenterPage key={organizationId+":"+selectedId} quick initialLabel={seed}/>}
  </>}
 </AdminDialog>;
}
