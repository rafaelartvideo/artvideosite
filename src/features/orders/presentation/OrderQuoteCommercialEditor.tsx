import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Image, LoaderCircle, Pencil, Pin, Plus, Search, Trash2 } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, FCurrencyInput, FInput, FTextarea, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { cn, formatCurrency } from "@/shared/domain/formatters";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { CatalogResults, NumberStepper } from "./OrderCommercialControls";
import { searchOrderProducts, searchOrderServices, listOrderRelatedProducts, type OrderCatalogOption } from "../infrastructure/order-commercial-items.repository";
import { CompatibleProductCarousel } from "@/features/products/presentation/CompatibleProductCarousel";
import { DeviceCaptureBridge } from "./DeviceCaptureBridge";
import { OrderQuotePhotosSection } from "./OrderQuotePhotosSection";
import { listOrderQuotePhotos } from "../infrastructure/order-quote-photos.repository";
import type { OrderQuoteDraft, OrderQuoteItem } from "../infrastructure/order-quote.repository";

function positiveInteger(value: unknown) {
  const valueNumber = Math.trunc(Number(value || 0));
  return Number.isFinite(valueNumber) ? Math.max(1, valueNumber) : 1;
}
function nonNegativeNumber(value: unknown) {
  const valueNumber = Number(value || 0);
  return Number.isFinite(valueNumber) ? Math.max(0, valueNumber) : 0;
}
export const quoteItemTotal = (item: OrderQuoteItem) =>
  positiveInteger(item.quantity) * nonNegativeNumber(item.unit_price) + nonNegativeNumber(item.additional_cost);

function QuoteItemPicker({ orderId, category, onAdd, disabled, onCustomClick }: {
  orderId: string;
  category: "product" | "service";
  onAdd: (option: OrderCatalogOption, quantity: number, unitPrice: number) => void;
  disabled: boolean;
  onCustomClick?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<OrderCatalogOption[]>([]);
  const [selected, setSelected] = useState<OrderCatalogOption | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const relatedQuery = useQuery({
    queryKey: ["orders", "related-products", "quote", orderId, category, selected?.id],
    queryFn: () => listOrderRelatedProducts(orderId, [selected!.id]),
    enabled: Boolean(category === "product" && !disabled && orderId && selected?.id),
    staleTime: 15_000,
  });

  useEffect(() => {
    if (disabled || !searchOpen || selected || !orderId) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const results = await (category === "product"
          ? searchOrderProducts(orderId, search) : searchOrderServices(orderId, search));
        if (!cancelled) setOptions(results);
      } catch (error) {
        if (!cancelled) notifyAdmin(systemErrorMessage(error,
          category === "product" ? "Não foi possível buscar produtos." : "Não foi possível buscar serviços."), "error");
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [disabled, searchOpen, selected, orderId, search, category]);

  const select = (option: OrderCatalogOption) => {
    if (category === "product" && option.stock != null && option.stock <= 0) {
      notifyAdmin(option.name + " está sem estoque disponível e não pode ser adicionado à OS.", "error");
      setSelected(null);
      return;
    }
    setSelected(option);
    setSearch(option.name);
    setPrice(category === "service" ? String(option.price ?? 0) : option.price == null ? "" : String(option.price));
    setQuantity("1");
    setSearchOpen(false);
    setSearching(false);
  };
  const add = () => {
    if (!selected) return;
    if (category === "product" && selected.stock != null && selected.stock < positiveInteger(quantity)) {
      notifyAdmin("Quantidade maior que o estoque disponível deste produto.", "error");
      return;
    }
    if (price.trim() === "") {
      notifyAdmin("Informe o preço unitário do produto.", "error");
      return;
    }
    onAdd(selected, positiveInteger(quantity), nonNegativeNumber(price));
    setSelected(null); setSearch(""); setPrice(""); setQuantity("1"); setSearchOpen(false); setSearching(false);
    notifyAdmin(category === "product" ? "Produto adicionado ao orçamento." : "Serviço adicionado ao orçamento.", "success");
  };

  const isService = category === "service";
  const fixedPrice = isService || selected?.price != null && selected.price > 0;
  return <Section title={isService ? "Incluir serviço" : "Incluir produto"}
    className={cn("relative !overflow-visible", searchOpen && !selected ? "z-30" : "z-0")}>
    <div className="space-y-3">
      <div>
        <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          {isService ? "Serviço" : "Produto"}
        </label>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
          <input value={search} aria-busy={searching || undefined}
            disabled={disabled}
            onFocus={() => { setSearchOpen(true); if (!selected) setSearching(true); }}
            onBlur={() => window.setTimeout(() => { setSearchOpen(false); setSearching(false); }, 120)}
            onChange={event => { setSearch(event.target.value); setSelected(null); setSearchOpen(true); setSearching(true); setOptions([]); }}
            placeholder={isService ? "Busque no catálogo de serviços" : "Busque no estoque por nome ou SKU"}
            className={cn(INPUT,"pl-9 pr-10")}
            aria-label={isService ? "Buscar serviço" : "Buscar produto"}
            aria-expanded={searchOpen && !selected}/>
          {searchOpen && !selected && searching && <span role="status" aria-label="Consultando" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-primary"><LoaderCircle size={16} className="animate-spin" aria-hidden="true"/></span>}
          <CatalogResults
            open={searchOpen && !selected}
            fourRows={isService}
            loading={searching}
            options={options}
            emptyLabel={isService ? "Nenhum serviço encontrado." : "Nenhum produto encontrado."}
            formatCurrency={formatCurrency}
            onSelect={select}
            isUnavailable={isService ? undefined : option => option.stock != null && option.stock <= 0}
            unavailableLabel={isService ? undefined : () => "Sem estoque"}
            onUnavailable={isService ? undefined : option => notifyAdmin(option.name + " está sem estoque disponível e não pode ser adicionado à OS.","error")}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[110px_minmax(0,1fr)_auto] sm:gap-3">
        <NumberStepper label="Quantidade" value={quantity} min={1} step={1} integer className="w-full"
          disabled={!selected || disabled} onChange={setQuantity}/>
        <div className="min-w-0 w-full">
          <FCurrencyInput label="Preço unitário" placeholder="R$ 0,00" value={price}
            onChange={(event:any) => setPrice(event.target.value)}
            disabled={!selected || disabled || Boolean(fixedPrice)}/>
        </div>
        <BtnPrimary className="col-span-2 h-[42px] w-full px-2 sm:col-span-1 sm:w-[130px] sm:px-3"
          disabled={!selected || disabled || price.trim() === ""}
          onClick={add}><Plus size={15}/> Adicionar</BtnPrimary>
      </div>
      {!isService && selected && Boolean(relatedQuery.data?.length) && <CompatibleProductCarousel
        title="Produtos relacionados"
        sourceName={selected.name}
        products={(relatedQuery.data || []).map(item => ({
          id:item.inventory_item_id,name:item.name,sku:item.sku,barcode:item.barcode,
          coverMediaId:item.cover_media_id,price:item.price,stock:item.stock,unit:item.unit,
          relationType:item.relation_type,matchedCode:item.matched_code,
        }))}
        actionLabel="Selecionar"
        disabled={disabled}
        onPick={item => select({
          id:item.id,name:item.name,description:null,unit:item.unit || "un",
          price:item.price ?? null,stock:item.stock ?? 0,price_at_completion:false,
        })}
      />}
      {selected && (isService ? <p className="text-[10px] leading-relaxed text-muted-foreground">
        {selected.price_at_completion
          ? "Valor a definir na conclusão da OS."
          : selected.price == null || selected.price === 0
            ? "Serviço sem preço cadastrado; a inclusão não exige valor."
            : "Valor fixado no cadastro do serviço."}
      </p> : <p className="pb-1 text-[10px] text-muted-foreground">
        Estoque atual: {selected.stock ?? 0} {selected.unit}. Produto previsto no orçamento, sem reserva nem baixa do estoque. A disponibilidade pode mudar até a aprovação.
      </p>)}
      {isService && !disabled && <div className="flex items-center justify-between gap-3 border-t border-border pb-1 pt-3">
        <p className="min-w-0 flex-1 text-[10px] leading-relaxed text-muted-foreground">
          Serviços sem preço podem ser adicionados normalmente. Os demais seguem o valor definido no cadastro.
        </p>
        <span className="h-8 w-px shrink-0 bg-border" aria-hidden="true" />
        <AdminButton variant="tertiary" onClick={onCustomClick} className="h-[42px] w-[130px] shrink-0 justify-center px-3">
          <Plus size={15}/> Avulso
        </AdminButton>
      </div>}
    </div>
  </Section>;
}

export function OrderQuoteCommercialEditor({orderId,organizationId,draft,onChange,disabled,photosOnly=false,canUploadPhotos=false,canRemovePhotos=false,photoBusy=false,onPrepareCapture,onUploadPhoto,onRemoveCapturedPhoto}: {
  orderId: string;
  organizationId:string;
  photosOnly?:boolean;
  canUploadPhotos?:boolean;
  canRemovePhotos?:boolean;
  photoBusy?:boolean;
  onPrepareCapture:(ids:string[])=>Promise<void>;
  onUploadPhoto:(file:File,itemId:string,captureEventId?:number)=>Promise<void>;
  onRemoveCapturedPhoto:(photoId:string,itemId:string)=>Promise<void>;
  draft: OrderQuoteDraft;
  onChange: (next: OrderQuoteDraft) => void;
  disabled: boolean;
}) {
  const [legacyOpen,setLegacyOpen]=useState(false);
  const quotePhotos=useQuery({queryKey:["orders","quote-photos",organizationId,orderId],queryFn:()=>listOrderQuotePhotos(organizationId,orderId),enabled:Boolean(organizationId&&orderId),staleTime:120_000,refetchOnWindowFocus:false});
  const legacyCount=(quotePhotos.data||[]).filter(photo=>!photo.quoteItemId).length;
  const serviceTargets=draft.items.filter(item=>item.item_type!=="product"&&item.quote_item_id).map(item=>({id:item.quote_item_id!,label:item.title_snapshot}));
  const photoActions=<>
    {legacyCount>0&&<AdminButton variant="secondary" size="sm" ariaLabel="Fotos anteriores sem serviço vinculado" onClick={()=>setLegacyOpen(true)}><Image size={15}/> Fotos anteriores ({legacyCount})</AdminButton>}
    {canUploadPhotos&&serviceTargets.length>0&&<DeviceCaptureBridge key={JSON.stringify(serviceTargets)} context="quote" standalonePhotos quoteTargets={serviceTargets} quoteOrderId={orderId} disabled={photoBusy}
      onBeforeStart={()=>onPrepareCapture(serviceTargets.map(target=>target.id))} onSerial={()=>undefined}
      onRemoveQuotePhoto={onRemoveCapturedPhoto}
      onPhoto={(file,_kind,itemId,captureEventId)=>{if(!itemId||!serviceTargets.some(target=>target.id===itemId))throw Error("Serviço não disponível nesta captura.");return onUploadPhoto(file,itemId,captureEventId);}}/>}
  </>;
  const legacyDialog=<AdminDialog open={legacyOpen} onClose={()=>setLegacyOpen(false)} title="Fotos anteriores do orçamento" description="Imagens cadastradas antes da vinculação por serviço. Nenhuma foi transferida automaticamente.">
    <OrderQuotePhotosSection organizationId={organizationId} orderId={orderId} quoteItemId={null} canUpload={false} canRemove={false}/>
  </AdminDialog>;
  const renderServicePhotos=(item:OrderQuoteItem)=>item.item_type!=="product"&&item.quote_item_id?<OrderQuotePhotosSection key={item.quote_item_id} organizationId={organizationId} orderId={orderId} quoteItemId={item.quote_item_id} inline
    canUpload={canUploadPhotos&&!photoBusy} canRemove={canRemovePhotos&&!photoBusy} onUpload={onUploadPhoto}/>:null;
  const [customOpen,setCustomOpen]=useState(false);
  const [editingCustomIndex,setEditingCustomIndex]=useState<number|null>(null);
  const [customName,setCustomName]=useState("");
  const [customDescription,setCustomDescription]=useState("");
  const [customQuantity,setCustomQuantity]=useState("1");
  const [customPrice,setCustomPrice]=useState("");
  const patch=(value:Partial<OrderQuoteDraft>)=>onChange({...draft,...value});
  const closeCustomModal=()=>{
    setCustomOpen(false);setEditingCustomIndex(null);
    setCustomName("");setCustomDescription("");setCustomPrice("");setCustomQuantity("1");
  };
  const openNewCustom=()=>{closeCustomModal();setCustomOpen(true);};
  const editCustom=(index:number,item:OrderQuoteItem)=>{
    if(disabled||item.item_type!=="custom_service")return;
    setEditingCustomIndex(index);
    setCustomName(item.title_snapshot);
    setCustomDescription(item.description_snapshot);
    setCustomOpen(true);
  };
  const saveCustom=()=>{
    const name=customName.trim();
    if(!name)return;
    if(editingCustomIndex!==null){
      const current=draft.items[editingCustomIndex];
      if(!current || current.item_type!=="custom_service")return;
      updateItem(editingCustomIndex,{title_snapshot:name,description_snapshot:customDescription.trim()});
      notifyAdmin("Serviço avulso atualizado.","success");
    }else{
      if(customPrice.trim()==="")return;
      patch({items:[...draft.items,{
        item_type:"custom_service",quote_item_id:crypto.randomUUID(),inventory_item_id:null,general_service_id:null,
        title_snapshot:name,description_snapshot:customDescription.trim(),
        quantity:positiveInteger(customQuantity),unit_price:nonNegativeNumber(customPrice),
        additional_cost:0,catalog_price_fixed:false,
      }]});
      notifyAdmin("Serviço avulso adicionado ao orçamento.","success");
    }
    closeCustomModal();
  };
  const add=(category:"product"|"service",option:OrderCatalogOption,quantity:number,price:number)=>{
    patch({items:[...draft.items,{
      item_type:category,...(category==="service"?{quote_item_id:crypto.randomUUID()}:{}),title_snapshot:option.name,description_snapshot:option.description||"",
      quantity,unit_price:price,additional_cost:0,
      general_service_id:category==="service"?option.id:null,
      inventory_item_id:category==="product"?option.id:null,
      catalog_price_fixed:category==="service"||option.price!=null&&option.price>0,
    }]});
  };
  const updateItem=(index:number,value:Partial<OrderQuoteItem>)=>
    patch({items:draft.items.map((item,i)=>i===index?{...item,...value}:item)});
  const products=draft.items.filter(i=>i.item_type==="product").reduce((v,i)=>v+quoteItemTotal(i),0);
  const services=draft.items.filter(i=>i.item_type!=="product").reduce((v,i)=>v+quoteItemTotal(i),0);
  const subtotal=products+services;
  const discount=draft.discount_type==="percentage"?subtotal*nonNegativeNumber(draft.discount_value)/100:nonNegativeNumber(draft.discount_value);

  if(photosOnly){const visible=draft.items.filter(item=>item.item_type!=="product"&&item.quote_item_id&&(quotePhotos.data||[]).some(photo=>photo.quoteItemId===item.quote_item_id));
    if(!visible.length&&!legacyCount)return null;
    return <><Section title="Itens do orçamento" actions={photoActions} flush><div className="grid items-start gap-3 p-3 xl:grid-cols-2">{visible.map(item=><article key={item.quote_item_id} className="rounded-xl border border-border bg-card p-3"><strong className="text-sm">{item.title_snapshot}</strong>{renderServicePhotos(item)}</article>)}</div></Section>{legacyDialog}</>;
  }
  return <div className="space-y-4">
    {legacyDialog}
    {!disabled && <div className="grid gap-4 lg:grid-cols-2">
      <QuoteItemPicker orderId={orderId} category="product" onAdd={(o,q,p)=>add("product",o,q,p)} disabled={disabled}/>
      <QuoteItemPicker orderId={orderId} category="service" onAdd={(o,q,p)=>add("service",o,q,p)} disabled={disabled} onCustomClick={openNewCustom}/>
    </div>}
    <Section title={<span className="inline-flex items-center gap-2">Itens do orçamento
      <span className="inline-flex min-w-6 items-center justify-center rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary">{draft.items.length}</span>
    </span>} actions={photoActions} flush>
      {draft.items.length === 0
        ? <div className="flex min-h-24 items-center justify-center p-5 text-center text-sm text-muted-foreground">
          Nenhum produto ou serviço foi adicionado a este orçamento.
        </div>
        : <div className="grid min-w-0 grid-cols-1 items-start gap-3 p-3 sm:gap-4 sm:p-4 xl:grid-cols-2">
          {draft.items.map((item,index)=>({item,index}))
            .sort((a,b)=>Number(Boolean(b.item.pinned))-Number(Boolean(a.item.pinned))||a.index-b.index)
            .map(({item,index})=>{
            const fixedPrice = item.item_type==="service" ||
              item.catalog_price_fixed === true || (item.item_type==="product" && Boolean(item.inventory_item_id) && item.catalog_price_fixed !== false);
            return <article key={item.quote_item_id||index} aria-label={item.title_snapshot}
              className="group flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card transition-colors duration-200 hover:border-primary/40 focus-within:border-primary/50">
              <header className="flex min-w-0 items-center justify-between gap-3 border-b border-border bg-muted/30 px-3 py-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {item.item_type==="product"?"Produto":item.item_type==="custom_service"?"Serviço Avulso":"Serviço"}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {(!disabled || item.pinned) && <AdminIconButton
                    ariaLabel={(item.pinned?"Desafixar ":"Fixar ")+item.title_snapshot}
                    title={item.pinned?"Desafixar item":"Fixar item no início da lista"}
                    disabled={disabled}
                    variant={item.pinned?"tertiary":"ghost"}
                    onClick={()=>updateItem(index,{pinned:!item.pinned})}>
                    <Pin size={15} fill={item.pinned?"currentColor":"none"}/>
                  </AdminIconButton>}
                  {!disabled && item.item_type==="custom_service" && <AdminIconButton
                    ariaLabel={"Editar serviço avulso "+item.title_snapshot} title="Editar serviço avulso"
                    onClick={()=>editCustom(index,item)}><Pencil size={15}/></AdminIconButton>}
                  {!disabled&&<AdminIconButton ariaLabel={"Remover "+item.title_snapshot} variant="danger"
                    onClick={()=>{
                      patch({items:draft.items.filter((_,i)=>i!==index)});
                      notifyAdmin("Item removido do orçamento.","success");
                    }}><Trash2 size={15}/></AdminIconButton>}
                </div>
              </header>
              <div className="flex min-w-0 flex-col p-3.5 sm:p-4">
                <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center">
                  <strong className="min-w-0 break-words text-sm font-bold text-foreground">{item.title_snapshot}</strong>
                  <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border"/>
                  <strong className="shrink-0 whitespace-nowrap text-sm font-black text-emerald-700 dark:text-emerald-300">
                    {formatCurrency(quoteItemTotal(item))}
                  </strong>
                </div>
                <div className="mt-4 grid min-w-0 gap-3 border-t border-border/60 pt-3 sm:grid-cols-3">
                  <NumberStepper label="Quantidade" ariaLabel="Quantidade"
                    value={String(item.quantity)} min={1} step={1} integer
                    className="min-w-0 w-full" inputClassName="text-center" disabled={disabled}
                    onChange={next=>updateItem(index,{quantity:positiveInteger(next)})}/>
                  <div className="min-w-0 space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Preço unitário</label>
                    {fixedPrice ? <div className={cn(INPUT,"flex min-h-[42px] items-center justify-center bg-muted text-center text-sm font-semibold text-muted-foreground")}>
                      {formatCurrency(nonNegativeNumber(item.unit_price))}
                    </div> : <FCurrencyInput aria-label="Preço unitário" placeholder="R$ 0,00"
                      disabled={disabled} value={String(item.unit_price)}
                      onChange={(event:any)=>updateItem(index,{unit_price:nonNegativeNumber(event.target.value)})}/>}
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Custo adicional</label>
                    <FCurrencyInput aria-label="Custo adicional" placeholder="R$ 0,00" disabled={disabled}
                      value={String(item.additional_cost)}
                      onChange={(event:any)=>updateItem(index,{additional_cost:nonNegativeNumber(event.target.value)})}/>
                  </div>
                </div>
                {item.item_type==="custom_service" && Boolean(item.description_snapshot) &&
                  <div className="mt-3 border-t border-border/60 pt-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Descrição</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{item.description_snapshot}</p>
                  </div>}
                {renderServicePhotos(item)}
              </div>
            </article>;
          })}
        </div>}
    </Section>
    {draft.items.some(item=>item.item_type==="product") && <p className="text-xs text-muted-foreground">Produtos no orçamento são apenas previstos: não ficam reservados, não congelam o saldo e não geram baixa no estoque antes da aprovação e do fluxo de peças.</p>}
    <Section title="Resumo do orçamento">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-3">
          {([["Total produtos",products],["Total serviços",services],["Subtotal",subtotal],["Desconto",-discount]] as const)
            .map(([label,value])=><div className="flex items-center justify-between gap-4 border-b border-border py-2 text-sm" key={label}>
              <span className="text-muted-foreground">{label}</span><strong className={label==="Desconto"?"text-red-600 dark:text-red-400":"text-emerald-700 dark:text-emerald-300"}>{formatCurrency(value)}</strong></div>)}
          <div className="flex justify-between pt-2 text-sm font-bold">
            <span>Total do orçamento</span><strong className="text-lg font-black text-emerald-700 dark:text-emerald-300">{formatCurrency(Math.max(0,subtotal-discount))}</strong></div>
        </div>
        <div className="border border-border bg-muted/35 p-4">
          <p className="mb-3 text-xs font-black uppercase tracking-[0.12em]">Desconto</p>
          <div className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)] lg:grid-cols-1">
            <div><label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Tipo</label>
              <AdminSelect value={draft.discount_type} disabled={disabled}
                onValueChange={type=>patch({discount_type:type==="percentage"?"percentage":"amount",discount_value:0})}
                options={[{value:"percentage",label:"Percentual (%)"},{value:"amount",label:"Valor (R$)"}]}/>
            </div>
            {draft.discount_type==="amount"
              ? <FCurrencyInput label="Valor do desconto" value={String(draft.discount_value)}
                  disabled={disabled} placeholder="R$ 0,00"
                  onChange={(e:any)=>patch({discount_value:nonNegativeNumber(e.target.value)})}/>
              : <NumberStepper label="Percentual (%)" value={String(draft.discount_value)}
                  min={0} max={100} step={1} disabled={disabled}
                  onChange={value=>patch({discount_value:Math.min(100,nonNegativeNumber(value))})}/>}
          </div>
        </div>
      </div>
      <div className="mt-4 space-y-1.5"><FInput type="date" label="Validade da proposta"
        value={draft.valid_until||""} disabled={disabled}
        onChange={(e:any)=>patch({valid_until:e.target.value||null})}/>
        <p className="text-xs text-muted-foreground">Prazo máximo estimado para análise e aprovação: 3 dias.</p>
      </div>
    </Section>

    <AdminDialog open={customOpen}
      onClose={closeCustomModal}
      title={editingCustomIndex===null?"Serviço Avulso":"Editar serviço avulso"}
      description={editingCustomIndex===null
        ?"Este serviço ficará vinculado somente a este orçamento e não será salvo no catálogo de serviços."
        :"Altere o título e a descrição do serviço neste orçamento."}
      className="max-w-xl"
      footer={<div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <BtnSecondary onClick={closeCustomModal}>Cancelar</BtnSecondary>
        <BtnPrimary disabled={!customName.trim()||(editingCustomIndex===null&&customPrice.trim()==="")}
          onClick={saveCustom}>{editingCustomIndex===null?"Adicionar serviço":"Salvar"}</BtnPrimary>
      </div>}>
      <div className="space-y-4">
        <FInput label="Nome do serviço" required value={customName}
          onChange={(e:any)=>setCustomName(e.target.value)} placeholder="Ex.: Ajuste de conector"/>
        <FTextarea label="Descrição" rows={4} value={customDescription}
          onChange={(e:any)=>setCustomDescription(e.target.value)}
          placeholder="Descreva o que será executado nesta OS"/>
        {editingCustomIndex===null && <div className="grid gap-3 sm:grid-cols-2">
          <NumberStepper label="Quantidade" value={customQuantity} min={1} step={1} integer
            onChange={setCustomQuantity}/>
          <FCurrencyInput label="Preço unitário" placeholder="R$ 0,00" required
            value={customPrice} onChange={(e:any)=>setCustomPrice(e.target.value)}/>
        </div>}
      </div>
    </AdminDialog>
  </div>;
}
