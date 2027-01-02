import {useId,useState,type ReactNode} from "react";
import {CircleHelp,Printer,RotateCcw,Rows3,Save,Star,X} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {AdminButton,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,AdminSelect,FInput} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {Tooltip,TooltipContent,TooltipTrigger} from "@/shared/ui/primitives/tooltip";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {fetchSharedPrinters,dispatchSharedLabel} from "../application/shared-label-dispatch";
import {buildOrderLabelJob,DEMO_LABEL_ORDER} from "../application/print-order-label-direct";
import {alignmentTest,preparePrinterLabel,printerMedia,safePrintDesign,type PrinterMedia} from "../domain/adaptive-label";
import {DEFAULT_PAPER,PAPER_A4,MAX_ROW_GAP,MAX_PAGE_HEIGHT,initialDesign,validPaper,paperWidth,type LabelDesign,type LabelPaper} from "../domain/label-design";
import {serverOnline,isDocumentPrinter,isReceiptPrinter,receiptPaperWidth,isVirtualPrinter,type SharedPrinterServer} from "../domain/printer-preference";
import {LabelCanvas} from "./LabelCanvas";

const db=supabase as any;
export type NamedPaper={id:string;name:string;paper:LabelPaper};
export const cleanPaper=(p:LabelPaper):LabelPaper=>({width:p.width,height:p.height,columns:p.columns,gap:p.gap,margin:p.margin,maxWidth:p.maxWidth,offset:0});
export const paperPresets:NamedPaper[]=[
 {id:"elgin",name:"32 × 23 mm · 3 colunas",paper:DEFAULT_PAPER},
 {id:"40x30",name:"40 × 30 mm · 1 coluna",paper:{width:40,height:30,columns:1,gap:0,margin:1,maxWidth:42,offset:0}},
 {id:"50x50",name:"50 × 50 mm · 1 coluna",paper:{width:50,height:50,columns:1,gap:0,margin:1,maxWidth:52,offset:0}},
 {id:"100x50",name:"100 × 50 mm · 1 coluna",paper:{width:100,height:50,columns:1,gap:0,margin:1,maxWidth:102,offset:0}},
 {id:"receipt58",name:"Cupom térmico · 58 mm",paper:{width:58,height:100,columns:1,gap:0,margin:0,maxWidth:58,offset:0}},
 {id:"receipt80",name:"Cupom térmico · 80 mm",paper:{width:80,height:100,columns:1,gap:0,margin:0,maxWidth:80,offset:0}},
 {id:"a4",name:"A4 · 210 × 297 mm",paper:PAPER_A4}
];

function Help({label,text}:{label:string;text:string}){
 return <Tooltip><TooltipTrigger asChild><button type="button" aria-label={"Ajuda: "+label} className="shrink-0 rounded-full text-muted-foreground motion-interactive hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"><CircleHelp size={13}/></button></TooltipTrigger><TooltipContent className="z-[400] max-w-[260px]">{text}</TooltipContent></Tooltip>;
}
function Field({label,help,htmlFor,children}:{label:string;help:string;htmlFor?:string;children:ReactNode}){
 return <div className="flex min-w-0 flex-col"><div className="mb-1.5 flex min-h-8 items-end gap-1"><AdminFieldLabel label={label} htmlFor={htmlFor} className="!mb-0"/><Help label={label} text={help}/></div>{children}</div>;
}
function NumberField({label,help,value,min,max,step=.5,error,disabled,onChange}:{label:string;help:string;value:number|undefined;min:number;max:number;step?:number;error?:string;disabled:boolean;onChange:(n:number|undefined)=>void}){
 const id=useId();
 return <Field label={label} help={help} htmlFor={id}><FInput id={id} type="number" min={min} max={max} step={step} error={error} disabled={disabled} value={value!==undefined&&Number.isFinite(value)?value:""} onChange={(e:{target:{value:string}})=>onChange(e.target.value===""?undefined:Number(e.target.value))}/></Field>;
}
const range=(value:number|undefined,min:number,max:number)=>value===undefined||!Number.isFinite(value)||value<min||value>max?"Informe de "+min+" a "+max+".":undefined;

// Prévia em milímetros: o viewBox usa as medidas físicas, então proporções e espaçamentos são os da bobina.
function RollPreview({design,quantity,rows=3}:{design:LabelDesign;quantity:number;rows?:number}){
 const p=design.paper,gap=p.rowGap??0,width=paperWidth(p),height=rows*p.height+(rows-1)*gap,fitted=safePrintDesign(design);
 return <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Prévia proporcional da bobina" className="mx-auto block h-auto max-w-full" style={{width:width+"mm"}}>
  <rect width={width} height={height} fill="#cbd5e1"/>
  {Array.from({length:rows},(_,row)=>Array.from({length:p.columns},(_,col)=>{
   const x=p.margin+col*(p.width+p.gap),y=row*(p.height+gap);
   return <g key={row+":"+col}>
    <svg x={x} y={y} width={p.width} height={p.height}>{col<quantity?<LabelCanvas design={fitted}/>:<rect width={p.width} height={p.height} fill="white"/>}</svg>
    <rect x={x} y={y} width={p.width} height={p.height} fill="none" stroke="#64748b" strokeWidth=".2"/>
   </g>;
  }))}
 </svg>;
}

// Procedimento do manual do usuário Elgin L42 PRO (capítulos 5 e 7.4). O CRM não calibra a impressora.
function ElginCalibrationSteps(){
 return <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
  <li>Instale o rolo com as guias laterais encostadas, sem folga, e o sensor móvel todo à esquerda (posição de fábrica).</li>
  <li>Com a impressora ligada e só o LED verde aceso, segure FEED até o LED verde piscar duas vezes e solte. Algumas etiquetas avançam; se der certo, os LEDs RIBBON e ETIQUETA piscam rápido.</li>
  <li>Aperte FEED uma vez: deve avançar uma única etiqueta e parar no ponto de corte.</li>
  <li>Quando a calibração falha, a impressora muda sozinha para “Contínuo” e a posição passa a mudar de uma etiqueta para outra. No L42Pro Utility, em Ajustes, clique em Receber, escolha Tipo de Etiqueta “Gap (Transmissivo)”, clique em Enviar e calibre de novo.</li>
  <li>Para conferir o que está gravado, segure FEED até o LED piscar uma vez: o autoteste imprime o Tipo de Etiqueta.</li>
  <li>Repita a calibração sempre que trocar para uma etiqueta de outra altura. Em outros modelos da linha L42, confira os passos no manual do modelo.</li>
 </ol>;
}

export function PrinterCalibrationDialog({org,server,printer,profiles,canEdit,onSaved,onClose}:{org:string;server:SharedPrinterServer;printer:string;profiles:NamedPaper[];canEdit:boolean;onSaved:()=>Promise<unknown>;onClose:()=>void}){
 const stored=printerMedia(server,printer);
 const configured=server.printer_offsets&&Object.prototype.hasOwnProperty.call(server.printer_offsets,printer)?server.printer_offsets[printer]:undefined;
 const [draft,setDraft]=useState<{media:PrinterMedia;vertical:number|null}|null>(null),[saving,setSaving]=useState(false);
 const [rows,setRows]=useState(5),[showSteps,setShowSteps]=useState(false);
 const current=draft??{media:stored??{paper:null,horizontalOffset:0,dpi:203},vertical:configured??null};
 const media=current.media,vertical=current.vertical??0,paper=media.paper,feed=media.feed??"sensor";
 const options=[...paperPresets,...profiles.filter(p=>validPaper(p.paper))];
 const selected=paper?options.find(p=>JSON.stringify(cleanPaper(p.paper))===JSON.stringify(cleanPaper(paper)))?.id??"custom":"model";
 const change=(patch:Partial<PrinterMedia>)=>setDraft({...current,media:{...media,...patch}});
 const changePaper=(patch:Partial<LabelPaper>)=>change({paper:cleanPaper({...(paper??DEFAULT_PAPER),...patch})});
 const errors={
  width:paper?range(paper.width,10,200):undefined,
  height:paper?range(paper.height,10,297):undefined,
  columns:paper?range(paper.columns,1,6)??(Number.isInteger(paper.columns)?undefined:"Use um número inteiro."):undefined,
  gap:paper?range(paper.gap,0,15):undefined,
  margin:paper?range(paper.margin,0,20):undefined,
  maxWidth:paper?range(paper.maxWidth,20,210)??(paperWidth(paper)>paper.maxWidth+.0001?"A bobina ocupa "+paperWidth(paper).toFixed(1)+" mm e passa deste limite.":undefined):undefined,
  rowGap:media.rowGap===undefined?(feed==="continuous"?"Informe o espaçamento para o avanço contínuo.":undefined):range(media.rowGap,0,MAX_ROW_GAP)??(paper&&paper.height+media.rowGap>MAX_PAGE_HEIGHT?"Altura mais espaçamento passa de "+MAX_PAGE_HEIGHT+" mm.":undefined),
  vertical:range(vertical,-5,5),
  horizontal:range(media.horizontalOffset,-5,5),
 };
 const valid=Object.values(errors).every(e=>!e)&&(!paper||validPaper(paper));
 const draftMedia=():PrinterMedia=>({...media,paper:paper?cleanPaper(paper):null});
 // A prévia usa o mesmo cálculo da impressão, com os valores ainda não salvos.
 const offsets={...(server.printer_offsets??{})};
 if(current.vertical===null)delete offsets[printer];else offsets[printer]=current.vertical;
 const draftServer:SharedPrinterServer={...server,printer_offsets:offsets,printer_media:{...(server.printer_media??{}),[printer]:draftMedia()}};
 const documentPrinter=isDocumentPrinter(draftServer,printer);
 const receiptPrinter=isReceiptPrinter(draftServer,printer);
 const preview=!documentPrinter&&!receiptPrinter&&valid?(()=>{const job=buildOrderLabelJob({org,server:draftServer,printer,order:DEMO_LABEL_ORDER});return {design:preparePrinterLabel(job.design,draftServer,printer),quantity:job.quantity};})():null;

 const save=async(reset=false)=>{
  if(!canEdit||saving||(!reset&&!valid))return;setSaving(true);
  try{const {error}=await db.rpc("set_union_printer_media",{p_organization_id:org,p_server_id:server.id,p_printer:printer,p_media:reset?null:draftMedia(),p_vertical:reset?null:current.vertical});if(error)throw error;await onSaved();setDraft(null);notifyAdmin("Configuração da impressora salva.","success");}
  catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setSaving(false);}
 };
 const send=async(alignment:boolean)=>{
  if(saving||draft||!serverOnline(server))return;setSaving(true);
  try{
   const destination=JSON.stringify([server.id,printer]),servers=await fetchSharedPrinters(org),fresh=servers.find(s=>s.id===server.id);
   if(documentPrinter||receiptPrinter){
    const design=initialDesign(stored?.paper??PAPER_A4);design.elements[0].value="TESTE DE IMPRESSÃO\n"+design.paper.width+" × "+design.paper.height+" mm";
    await dispatchSharedLabel({org,destination,servers,design,quantity:1,start:1,name:"Teste de impressão",values:{},labelOnly:false});
   }else{
    // Mesmo caminho da impressão pela OS: só o conteúdo muda.
    const job=buildOrderLabelJob({org,server:fresh,printer,order:DEMO_LABEL_ORDER});
    if(alignment){const test=alignmentTest(job.paper,rows);await dispatchSharedLabel({org,destination,servers,design:test.design,quantity:test.quantity,start:1,batch:test.batch,name:"Teste de alinhamento",values:{}});}
    else await dispatchSharedLabel({org,destination,servers,design:job.design,quantity:job.quantity,start:1,name:"Teste de impressão",values:{}});
   }
   notifyAdmin("Teste enviado à impressora selecionada.","success");
  }catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setSaving(false);}
 };
 const savedRole=isDocumentPrinter(server,printer)?"a4":receiptPaperWidth(server,printer)?"receipt":"label";
 const defaultKey=server.default_label_printer===printer?"default_label_printer":server.default_document_printer===printer?"default_document_printer":server.default_receipt_printer===printer?"default_receipt_printer":savedRole==="a4"?"default_document_printer":savedRole==="receipt"?"default_receipt_printer":"default_label_printer";
 const isDefault=server[defaultKey]===printer;
 const expectedKey=savedRole==="a4"?"default_document_printer":savedRole==="receipt"?"default_receipt_printer":"default_label_printer";
 const roleLabel=defaultKey==="default_document_printer"?"documentos A4":defaultKey==="default_receipt_printer"?"cupons térmicos":"etiquetas";
 const canSetDefault=!!stored?.paper&&!isVirtualPrinter(printer)&&defaultKey===expectedKey;
 const changeDefault=async()=>{
  if(!canEdit||saving||draft||(!isDefault&&!canSetDefault))return;
  setSaving(true);
  try{
   const patch=defaultKey==="default_label_printer"?{default_label_printer:isDefault?null:printer}:{[defaultKey]:isDefault?null:printer};
   let request=db.from("union_print_servers").update(patch).eq("organization_id",org).eq("id",server.id).eq("archived",false);
   if(!isDefault)request=request.contains("printers",[printer]);else request=request.eq(defaultKey,printer);
   const {error}=await request.select("id").single();
   if(error)throw error;
   await onSaved();notifyAdmin(isDefault?"Padrão removido desta estação.":"Impressora padrão definida para esta estação.","success");
  }catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setSaving(false);}
 };
 const locked=!canEdit||saving;
 const testBlocked=saving||!!draft||!serverOnline(server)||isVirtualPrinter(printer);
 const footer=<div className="flex w-full flex-wrap items-center justify-end gap-2">
  <AdminButton size="sm" variant="secondary" disabled={saving} onClick={onClose}><X size={14}/> Cancelar</AdminButton>
  {canEdit&&<AdminButton size="sm" variant="secondary" disabled={saving||(!stored&&configured===undefined&&!draft)} onClick={()=>void save(true)}><RotateCcw size={14}/> Restaurar modelo</AdminButton>}
  <AdminButton size="sm" variant="secondary" disabled={testBlocked} onClick={()=>void send(false)}><Printer size={14}/> Teste de impressão</AdminButton>
  {canEdit&&<AdminButton size="sm" loading={saving} disabled={saving||!valid||!draft} onClick={()=>void save()}><Save size={14}/> Salvar</AdminButton>}
 </div>;
 const grid="grid grid-cols-2 items-start gap-2 sm:grid-cols-3";
 return <AdminDialog open onClose={()=>{if(!saving)onClose();}} closable={!saving} minimizable={false} showOverlay={false} modal={false} nestedScrollAssist title="Configurar impressora" description={server.name+" · "+printer} className="!max-w-[720px]" bodyClassName="space-y-4" footer={footer}>
  <section className="space-y-2 border-b border-border pb-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><p className="text-sm font-semibold">Destino desta estação</p><p className="text-xs text-muted-foreground">{isDefault&&!canSetDefault?"Padrão incompatível com o papel atual. Remova ou ajuste o papel.":isDefault?"Padrão para "+roleLabel+".":isVirtualPrinter(printer)?"Impressora virtual — não disponível para impressão direta.":!stored?.paper?"Configure e salve o papel para definir o padrão.":"Não definida como padrão de "+roleLabel+"."}</p></div>
    {canEdit&&(isDefault||canSetDefault)&&<AdminButton size="sm" variant="secondary" disabled={saving||!!draft} onClick={()=>void changeDefault()}><Star size={15} className={isDefault?"fill-current":""}/>{isDefault?"Remover padrão":"Definir como padrão"}</AdminButton>}
   </div>
  </section>
  <section className="space-y-3">
   <h3 className="text-sm font-semibold">Papel</h3>
   <Field label="Papel ativo" help="Modelo de papel desta impressora. Em “Usar papel do modelo”, valem as medidas salvas no navegador."><AdminSelect ariaLabel="Papel ativo" disabled={locked} value={selected} onValueChange={id=>change({paper:id==="model"?null:id==="custom"?cleanPaper(paper??DEFAULT_PAPER):cleanPaper(options.find(p=>p.id===id)?.paper??DEFAULT_PAPER)})} options={[{value:"model",label:"Usar papel do modelo"},{value:"custom",label:"Personalizado"},...options.map(p=>({value:p.id,label:p.name}))]}/></Field>
   {paper&&<div className={grid}>
    <NumberField label="Largura (mm)" help="Largura de uma etiqueta, sem o espaçamento." value={paper.width} min={10} max={200} error={errors.width} disabled={locked} onChange={n=>changePaper({width:n??NaN})}/>
    <NumberField label="Altura (mm)" help="Altura de uma etiqueta no sentido do avanço, sem o espaçamento." value={paper.height} min={10} max={297} error={errors.height} disabled={locked} onChange={n=>changePaper({height:n??NaN})}/>
    <NumberField label="Etiquetas por fileira" help="Quantas etiquetas há lado a lado na bobina." value={paper.columns} min={1} max={6} step={1} error={errors.columns} disabled={locked} onChange={n=>changePaper({columns:n??NaN})}/>
    <NumberField label="Espaçamento horizontal (mm)" help="Distância entre duas etiquetas da mesma fileira." value={paper.gap} min={0} max={15} error={errors.gap} disabled={locked} onChange={n=>changePaper({gap:n??NaN})}/>
    <NumberField label="Margem lateral (mm)" help="Sobra da bobina de cada lado, antes da primeira e depois da última etiqueta." value={paper.margin} min={0} max={20} error={errors.margin} disabled={locked} onChange={n=>changePaper({margin:n??NaN})}/>
    <NumberField label="Largura útil máxima (mm)" help="Maior largura que a impressora consegue imprimir." value={paper.maxWidth} min={20} max={210} error={errors.maxWidth} disabled={locked} onChange={n=>changePaper({maxWidth:n??NaN})}/>
   </div>}
  </section>
  {!documentPrinter&&!receiptPrinter&&<section className="space-y-3 border-t border-border pt-4">
   <h3 className="text-sm font-semibold">Avanço da bobina</h3>
   <div className={grid}>
    <div className="col-span-2"><Field label="Como a fileira avança" help="Com sensor, a impressora para em cada intervalo entre etiquetas (GAP). No avanço contínuo, o CRM envia a altura somada ao espaçamento vertical; use só em bobina sem intervalo detectável."><AdminSelect ariaLabel="Como a fileira avança" disabled={locked} value={feed} onValueChange={v=>change({feed:v==="continuous"?"continuous":"sensor"})} options={[{value:"sensor",label:"Sensor de intervalo (GAP)"},{value:"continuous",label:"Avanço contínuo"}]}/></Field></div>
    <NumberField label="Espaçamento vertical (mm)" help="Distância entre o fim de uma fileira e o começo da próxima. Com sensor, serve à prévia; no avanço contínuo, define o passo." value={media.rowGap} min={0} max={MAX_ROW_GAP} error={errors.rowGap} disabled={locked} onChange={n=>change({rowGap:n})}/>
   </div>
  </section>}
  {!documentPrinter&&!receiptPrinter&&<section className="space-y-3 border-t border-border pt-4">
   <h3 className="text-sm font-semibold">Posicionamento</h3>
   <div className={grid}>
    <NumberField label="Ajuste horizontal (mm)" help="Move o conteúdo dentro da etiqueta. Positivo vai para a direita; negativo, para a esquerda." value={media.horizontalOffset} min={-5} max={5} error={errors.horizontal} disabled={locked} onChange={n=>change({horizontalOffset:n??NaN})}/>
    <NumberField label="Ajuste vertical (mm)" help="Move o conteúdo dentro da etiqueta, sem mudar o avanço. Positivo desce; negativo sobe." value={vertical} min={-5} max={5} error={errors.vertical} disabled={locked} onChange={n=>setDraft({...current,vertical:n??NaN})}/>
    <Field label="Resolução" help="Resolução real da impressora. A Elgin L42 padrão é de 203 dpi."><AdminSelect ariaLabel="Resolução" disabled={locked} value={String(media.dpi)} onValueChange={v=>change({dpi:Number(v)===300?300:203})} options={[{value:"203",label:"203 dpi"},{value:"300",label:"300 dpi"}]}/></Field>
   </div>
  </section>}
  {preview&&<section className="space-y-2 border-t border-border pt-4">
   <h3 className="text-sm font-semibold">Pré-visualização</h3>
   <RollPreview design={preview.design} quantity={preview.quantity}/>
   <p className="text-center text-xs text-muted-foreground">Bobina de {paperWidth(preview.design.paper).toFixed(1)} mm · etiqueta de {preview.design.paper.width} × {preview.design.paper.height} mm</p>
  </section>}
  {!documentPrinter&&!receiptPrinter&&!isVirtualPrinter(printer)&&<section className="space-y-2 border-t border-border pt-4">
   <h3 className="text-sm font-semibold">Teste de alinhamento</h3>
   <div className="flex flex-wrap items-end gap-2">
    <div className="w-40"><Field label="Fileiras" help="Imprime fileiras numeradas com uma moldura a 4 mm de cada borda. Compare a primeira com a última: a moldura não pode subir nem descer."><AdminSelect ariaLabel="Fileiras do teste" disabled={saving} value={String(rows)} onValueChange={v=>setRows(Number(v))} options={[1,5,10,20].map(n=>({value:String(n),label:n===1?"1 fileira":n+" fileiras"}))}/></Field></div>
    <AdminButton size="sm" variant="secondary" disabled={testBlocked||!valid} onClick={()=>void send(true)}><Rows3 size={14}/> Imprimir alinhamento</AdminButton>
   </div>
   {!!draft&&<p className="text-xs text-muted-foreground">Salve as alterações para imprimir os testes.</p>}
  </section>}
  {!documentPrinter&&!receiptPrinter&&/L-?42/i.test(printer)&&<section className="space-y-2 border-t border-border pt-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h3 className="text-sm font-semibold">Calibração do sensor (na impressora)</h3>
    <AdminButton size="sm" variant="tertiary" aria-expanded={showSteps} onClick={()=>setShowSteps(v=>!v)}><CircleHelp size={14}/> {showSteps?"Ocultar instruções":"Ver instruções"}</AdminButton>
   </div>
   {showSteps&&<ElginCalibrationSteps/>}
  </section>}
 </AdminDialog>;
}
