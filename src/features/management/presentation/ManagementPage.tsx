import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ChevronRight, File, FileText, Folder, FolderPlus, FolderOpen, Globe, KeyRound, Megaphone, MoreVertical, Link2, Pencil, Archive, Eye, EyeOff, Layers, Trash2, Plus, Upload, FolderInput, Server, Copy } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { HistoryImportProvisioning } from "./HistoryImportProvisioning";
import { UnionWhatsAppEnginePage } from "./UnionWhatsAppEnginePage";
import { ManagementWorkspaceTools } from "./ManagementWorkspaceTools";
import { ManagementTrashDialog } from "./ManagementTrashDialog";
import { AdminInlineSearch } from "@/shared/ui/admin/AdminInlineSearch";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { AdminButton, AdminCard, AdminCardContent, AdminDialog, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { FInput, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {
  createManagementFolder, createManagementSpace, listManagementFolders, listManagementRecords, listManagementSpaces, managementLogoUrl, uploadManagementLogo,
  openManagementFile, removeManagementFolder, removeManagementRecord, renameManagementFolder, moveManagementFolder, moveManagementRecord,
  saveManagementRecord, updateManagementSpace, uploadManagementFiles,
  listManagementFileVersions, uploadManagementFileVersion, saveManagementCredential, revealManagementCredential,
  searchManagementRecords, type ManagementFileVersion,
  type ManagementFolder, type ManagementKind, type ManagementRecord, type ManagementSpace,
} from "../infrastructure/management.repository";

type DialogKind = "space" | "folder" | "record" | null;
type RecordEditKind = Exclude<ManagementKind, "file">;
type MoveItem = {type:"folder"|"record";id:string;name:string;currentParent:string|null};
const TYPES: {value:RecordEditKind;label:string}[] = [
  {value:"note",label:"Anotação"}, {value:"account",label:"Conta / acesso"},
  {value:"website",label:"Site / domínio"}, {value:"campaign",label:"Campanha"}, {value:"link",label:"Link"},
];
function formatDate(value:string) {
  // Criação, atualização e versões são eventos reais: dia, mês, ano, hora e minuto.
  return new Date(value).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
}
function formatFileSize(size:number|null) {
  if(size==null) return "";
  if(size<1024) return `${size} B`;
  return size<1048576 ? `${(size/1024).toFixed(1)} KB` : `${(size/1048576).toFixed(1)} MB`;
}
function formatDetailDate(value:unknown) {
  if(typeof value!=="string")return "";
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match?`${match[3]}/${match[2]}/${match[1]}`:value;
}
function RecordDetail({label,value,action}:{label:string;value?:string|null;action?:ReactNode}) {
  return <div className="min-w-0 space-y-1">
    <p className="text-xs font-semibold text-muted-foreground">{label}</p>
    <div className="flex min-w-0 items-center gap-2">
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm text-foreground">{value||"—"}</p>
      {action}
    </div>
  </div>;
}
export function ManagementPage({spaceId,folderId,onRouteChange}:{
  spaceId?:string|null;folderId?:string|null;
  onRouteChange:(spaceId:string|null,folderId?:string|null)=>void;
}) {
  const {hasPermission,activeOrganization,activeOrganizationId}=useAuth();
  const canManage=hasPermission("platform.management.manage");
  const [spaces,setSpaces]=useState<ManagementSpace[]>([]);
  const [folders,setFolders]=useState<ManagementFolder[]>([]);
  const [records,setRecords]=useState<ManagementRecord[]>([]);
  const [loading,setLoading]=useState(true);
  const [contentLoading,setContentLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [search,setSearch]=useState("");
  const [searchResults,setSearchResults]=useState<ManagementRecord[]>([]);
  const [searchLoading,setSearchLoading]=useState(false);
  const [dialog,setDialog]=useState<DialogKind>(null);
  const [editingSpace,setEditingSpace]=useState<ManagementSpace|null>(null);
  const [editingFolder,setEditingFolder]=useState<ManagementFolder|null>(null);
  const [editingRecord,setEditingRecord]=useState<ManagementRecord|null>(null);
  const [name,setName]=useState("");
  const [description,setDescription]=useState("");
  const [iconText,setIconText]=useState("");
  const [accent,setAccent]=useState("#1032DC");
  const [logoFile,setLogoFile]=useState<File|null>(null);
  const [logoUrls,setLogoUrls]=useState<Record<string,string>>({});
  const [kind,setKind]=useState<RecordEditKind>("note");
  const [url,setUrl]=useState("");
  const [accountUser,setAccountUser]=useState("");
  const [metadata,setMetadata]=useState<Record<string,string>>({});
  const [newSecret,setNewSecret]=useState("");
  const [showSecret,setShowSecret]=useState(false);
  const [detailSelection,setDetailSelection]=useState<{record:ManagementRecord;organizationId:string|null;spaceId:string|null|undefined;folderId:string|null|undefined}|null>(null);
  const detailRecord=detailSelection&&detailSelection.organizationId===activeOrganizationId&&detailSelection.spaceId===spaceId&&detailSelection.folderId===folderId?detailSelection.record:null;
  const [detailSecret,setDetailSecret]=useState<string|null>(null);
  const [detailSecretLoading,setDetailSecretLoading]=useState(false);
  const [detailSecretError,setDetailSecretError]=useState(false);
  const [detailSecretVisible,setDetailSecretVisible]=useState(true);
  const [detailSecretRetry,setDetailSecretRetry]=useState(0);
  const [versionsRecord,setVersionsRecord]=useState<ManagementRecord|null>(null);
  const [versions,setVersions]=useState<ManagementFileVersion[]>([]);
  const [versionsLoading,setVersionsLoading]=useState(false);
  const [uploading,setUploading]=useState(false);
  const [trashOpen,setTrashOpen]=useState(false);
  const [engineOpen,setEngineOpen]=useState(false);
  const [historyImportOpen,setHistoryImportOpen]=useState(false);
  const [movingItem,setMovingItem]=useState<MoveItem|null>(null);
  const [moveDestination,setMoveDestination]=useState("");
  const [moving,setMoving]=useState(false);
  const [dragTarget,setDragTarget]=useState<string|null>(null);
  const draggedItemRef=useRef<MoveItem|null>(null);
  const [revision,setRevision]=useState(0);
  const uploadRef=useRef<HTMLInputElement|null>(null);
  const selectedSpace=spaces.find(s=>s.id===spaceId)||null;
  const selectedFolder=folders.find(f=>f.id===folderId)||null;
  const visibleFolderId=selectedFolder?.id||null;
  // A trilha mostra totais do diretório atual, independentemente do filtro de busca.
  const folderCount=folders.filter(f=>f.parent_id===visibleFolderId && !f.deleted_at).length;
  const recordCount=records.filter(r=>r.folder_id===visibleFolderId && !r.deleted_at).length;
  const folderChildren=useMemo(()=>folders.filter(f=>f.parent_id===visibleFolderId && !f.deleted_at)
    .filter(f=>f.name.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")))
    .sort((a,b)=>a.name.localeCompare(b.name,"pt-BR")), [folders,visibleFolderId,search]);
  const visibleRecords=useMemo(()=>records.filter(r=>r.folder_id===visibleFolderId && !r.deleted_at)
    .filter(r=>(r.title+" "+r.description).toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR")))
    .sort((a,b)=>a.title.localeCompare(b.title,"pt-BR")), [records,visibleFolderId,search]);
  const crumbs=useMemo(()=>{
    const path:ManagementFolder[]=[];
    let current=selectedFolder;
    const seen=new Set<string>();
    while(current && !seen.has(current.id)) {
      path.unshift(current);seen.add(current.id);
      current=folders.find(f=>f.id===current?.parent_id);
    }
    return path;
  },[folders,selectedFolder?.id]);

  useEffect(()=>{
    let current=true;setLoading(true);
    listManagementSpaces().then(data=>{if(current)setSpaces(data);})
      .catch(error=>notifyAdmin(systemErrorMessage(error,"Não foi possível carregar os projetos."),"error"))
      .finally(()=>{if(current)setLoading(false);});
    return()=>{current=false;};
  },[revision]);
  useEffect(()=>{
    let active=true;
    let allocated:string[]=[];
    Promise.all(spaces.filter(s=>s.logo_path).map(async space=>{
      try{return [space.id,await managementLogoUrl(space.logo_path!)] as const;}
      catch{return null;}
    })).then(items=>{
      const images=items.filter((entry):entry is readonly [string,string]=>entry!==null);
      if(!active){images.forEach(([,url])=>URL.revokeObjectURL(url));return;}
      allocated=images.map(([,url])=>url);
      setLogoUrls(Object.fromEntries(images));
    });
    return()=>{active=false;allocated.forEach(url=>URL.revokeObjectURL(url));};
  },[spaces]);
  useEffect(()=>{
    if(!spaceId){setFolders([]);setRecords([]);return;}
    let current=true;setContentLoading(true);
    Promise.all([listManagementFolders(spaceId),listManagementRecords(spaceId)]).then(([f,r])=>{
      if(current){setFolders(f);setRecords(r);}
    }).catch(error=>notifyAdmin(systemErrorMessage(error,"Não foi possível carregar as pastas."),"error"))
      .finally(()=>{if(current)setContentLoading(false);});
    return()=>{current=false;};
  },[spaceId,revision]);

  useEffect(()=>{
    if(!spaceId||search.trim().length<3){setSearchResults([]);setSearchLoading(false);return;}
    let cancelled=false;
    setSearchLoading(true);
    const timer=window.setTimeout(()=>{
      searchManagementRecords(search,spaceId||undefined)
        .then(items=>{if(!cancelled)setSearchResults(items);})
        .catch(error=>{if(!cancelled)notifyAdmin(systemErrorMessage(error,"Não foi possível buscar registros."),"error");})
        .finally(()=>{if(!cancelled)setSearchLoading(false);});
    },280);
    return()=>{cancelled=true;window.clearTimeout(timer);};
  },[search,spaceId,revision]);

  // Ordenação hierárquica para o seletor de destino; pastas excluídas nunca aparecem.
  const folderDestinations=useMemo(()=>{
    const result:{id:string;label:string}[]=[];
    const seen=new Set<string>();
    const visit=(parentId:string|null,level:number)=>{
      folders.filter(f=>!f.deleted_at&&f.parent_id===parentId)
        .sort((a,b)=>a.name.localeCompare(b.name,"pt-BR"))
        .forEach(folder=>{
          if(seen.has(folder.id))return;
          seen.add(folder.id);
          result.push({id:folder.id,label:"— ".repeat(Math.min(level,12))+folder.name});
          visit(folder.id,level+1);
        });
    };
    visit(null,0);
    return result;
  },[folders]);
  const isValidDestination=(item:MoveItem,destinationId:string|null)=>{
    if(!canManage||!spaceId||moving||item.currentParent===destinationId)return false;
    if(!destinationId)return item.type==="folder";
    let current=folders.find(f=>f.id===destinationId&&f.space_id===spaceId&&!f.deleted_at);
    if(!current)return false;
    const visited=new Set<string>();
    while(current&&!visited.has(current.id)){
      if(item.type==="folder"&&current.id===item.id)return false;
      visited.add(current.id);
      current=folders.find(f=>f.id===current?.parent_id);
    }
    return !current;
  };
  const openMove=(item:MoveItem)=>{
    if(!canManage)return;
    setMovingItem(item);
    setMoveDestination(item.currentParent||"");
  };
  const closeMove=()=>{
    if(moving)return;
    setMovingItem(null);
    setMoveDestination("");
  };
  const moveItemTo=async(item:MoveItem,destinationId:string|null)=>{
    if(!spaceId||!isValidDestination(item,destinationId))return;
    setMoving(true);
    try{
      if(item.type==="folder"){
        await moveManagementFolder(item.id,spaceId,destinationId);
        setFolders(current=>current.map(folder=>folder.id===item.id?{...folder,parent_id:destinationId}:folder));
      }else{
        await moveManagementRecord(item.id,spaceId,destinationId!);
        setRecords(current=>current.map(record=>record.id===item.id?{...record,folder_id:destinationId!}:record));
        setSearchResults(current=>current.map(record=>record.id===item.id?{...record,folder_id:destinationId!}:record));
      }
      setMovingItem(null);
      setMoveDestination("");
      setDragTarget(null);
      notifyAdmin(item.type==="folder"?"Pasta movida.":"Registro movido.");
    }catch(error){
      notifyAdmin(systemErrorMessage(error,"Não foi possível mover o item."),"error");
    }finally{
      draggedItemRef.current=null;
      setMoving(false);
    }
  };
  const startDrag=(event:DragEvent<HTMLElement>,item:MoveItem)=>{
    if(!canManage||moving){event.preventDefault();return;}
    draggedItemRef.current=item;
    event.dataTransfer.effectAllowed="move";
    event.dataTransfer.setData("text/plain",item.id);
  };
  const dragOver=(event:DragEvent<HTMLElement>,destinationId:string|null)=>{
    const item=draggedItemRef.current;
    if(!item||!isValidDestination(item,destinationId))return;
    event.preventDefault();
    event.dataTransfer.dropEffect="move";
    setDragTarget(destinationId||"root");
  };
  const dropOn=(event:DragEvent<HTMLElement>,destinationId:string|null)=>{
    const item=draggedItemRef.current;
    if(!item||!isValidDestination(item,destinationId))return;
    event.preventDefault();
    event.stopPropagation();
    draggedItemRef.current=null;
    setDragTarget(null);
    void moveItemTo(item,destinationId);
  };
  const endDrag=()=>{
    draggedItemRef.current=null;
    setDragTarget(null);
  };

  const resetForm=()=>{
    setName("");setDescription("");setIconText("");setAccent("#1032DC");setLogoFile(null);
    setKind("note");setUrl("");setAccountUser("");setMetadata({});setNewSecret("");setShowSecret(false);
    setEditingSpace(null);setEditingFolder(null);setEditingRecord(null);
  };
  const openSpace=(space?:ManagementSpace)=>{
    resetForm();if(space){setEditingSpace(space);setName(space.name);setDescription(space.description);setIconText(space.icon_text);setAccent(space.accent_color);}
    setDialog("space");
  };
  const openFolder=(folder?:ManagementFolder)=>{
    resetForm();if(folder){setEditingFolder(folder);setName(folder.name);}
    setDialog("folder");
  };
  const openRecord=(record?:ManagementRecord)=>{
    if(!canManage)return;
    resetForm();if(record){
      if(record.kind==="file")return;
      setEditingRecord(record);setName(record.title);setDescription(record.description);setKind(record.kind);
      setUrl(record.url||"");setAccountUser(String(record.metadata?.username||""));
      setMetadata(Object.fromEntries(Object.entries(record.metadata||{}).filter((entry):entry is [string,string]=>typeof entry[1]==="string")));
    }setDialog("record");
  };
  const close=()=>{if(!saving){setDialog(null);resetForm();}};
  const refresh=()=>setRevision(current=>current+1);
  const save=async()=>{
    if(!canManage||saving||!name.trim())return;
    setSaving(true);
    try{
      if(dialog==="space"){
        let targetId=editingSpace?.id;
        if(editingSpace) await updateManagementSpace(editingSpace.id,{name:name.trim(),description:description.trim(),icon_text:iconText.trim().slice(0,6),accent_color:accent});
        else targetId=(await createManagementSpace({name:name.trim(),description:description.trim(),icon_text:iconText.trim().slice(0,6),accent_color:accent})).id;
        if(logoFile&&targetId) await uploadManagementLogo(targetId,logoFile,editingSpace?.logo_path);
      } else if(dialog==="folder"&&spaceId){
        if(editingFolder)await renameManagementFolder(editingFolder.id,name.trim());
        else await createManagementFolder(spaceId,visibleFolderId,name.trim());
      } else if(dialog==="record"){
        const targetSpaceId=editingRecord?.space_id||spaceId;
        const targetFolderId=editingRecord?.folder_id||visibleFolderId;
        if(!targetSpaceId||!targetFolderId)throw new Error("Selecione uma pasta para salvar o registro.");
        const recordId=await saveManagementRecord({id:editingRecord?.id,space_id:targetSpaceId,folder_id:targetFolderId,
          title:name.trim(),kind,description:description.trim(),url:url.trim()||null,
          metadata:kind==="account"?{username:accountUser.trim()}:
            kind==="website"||kind==="campaign"?metadata:{}});
        if(kind==="account"&&newSecret)await saveManagementCredential(recordId,newSecret);
      }
      notifyAdmin("Registro salvo.");
      setDialog(null);resetForm();refresh();
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível salvar."),"error");}
    finally{setSaving(false);}
  };
  const archiveSpace=async(space:ManagementSpace)=>{
    if(!window.confirm(`Deseja ${space.is_archived?"restaurar":"arquivar"} o espaço "${space.name}"?`))return;
    try{await updateManagementSpace(space.id,{is_archived:!space.is_archived});refresh();notifyAdmin("Espaço atualizado.");}
    catch(error){notifyAdmin(systemErrorMessage(error),"error");}
  };
  const deleteFolder=async(folder:ManagementFolder)=>{
    if(!window.confirm(`Mover a pasta "${folder.name}" e seu conteúdo para a lixeira?`))return;
    try{await removeManagementFolder(folder.id);refresh();notifyAdmin("Pasta movida para a lixeira.");}
    catch(error){notifyAdmin(systemErrorMessage(error),"error");}
  };
  const deleteRecord=async(record:ManagementRecord)=>{
    if(!window.confirm(`Mover "${record.title}" para a lixeira?`))return;
    try{await removeManagementRecord(record);refresh();notifyAdmin("Registro movido para a lixeira.");}
    catch(error){notifyAdmin(systemErrorMessage(error),"error");}
  };
  const upload=async(files:FileList|null)=>{
    if(!files?.length||!spaceId||!visibleFolderId)return;
    setUploading(true);
    try{await uploadManagementFiles(spaceId,visibleFolderId,Array.from(files));refresh();notifyAdmin("Arquivo enviado.");}
    catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível enviar o arquivo."),"error");}
    finally{setUploading(false);if(uploadRef.current)uploadRef.current.value="";}
  };
  const openFile=async(record:ManagementRecord)=>{
    if(!record.storage_path)return;
    try{
      const signedUrl=await openManagementFile(record.storage_path);
      window.open(signedUrl,"_blank","noopener,noreferrer");
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível abrir o arquivo."),"error");}
  };
  const navigateFolder=(id:string|null)=>{setSearch("");onRouteChange(spaceId||null,id);};
  const setDetail=(key:string,value:string)=>setMetadata(current=>({...current,[key]:value}));
  const closeDetails=()=>{
    setDetailSelection(null);setDetailSecret(null);setDetailSecretLoading(false);
    setDetailSecretError(false);setDetailSecretVisible(true);
  };
  const openDetails=(record:ManagementRecord)=>{
    if(record.kind==="file"){void openFile(record);return;}
    setDetailSecret(null);setDetailSecretError(false);setDetailSecretVisible(true);
    setDetailSecretLoading(record.kind==="account"&&canManage);
    setDetailSelection({record,organizationId:activeOrganizationId,spaceId,folderId});
  };
  useEffect(()=>{
    if(!detailRecord||detailRecord.kind!=="account"||!canManage){
      setDetailSecret(null);setDetailSecretLoading(false);setDetailSecretError(false);
      return;
    }
    let current=true;
    setDetailSecret(null);setDetailSecretError(false);setDetailSecretLoading(true);
    revealManagementCredential(detailRecord.id)
      .then(secret=>{if(current)setDetailSecret(secret);})
      .catch(()=>{if(current)setDetailSecretError(true);})
      .finally(()=>{if(current)setDetailSecretLoading(false);});
    return()=>{current=false;};
  },[detailRecord,canManage,detailSecretRetry]);
  useEffect(()=>{
    if(!detailRecord)setDetailSelection(null);
  },[detailRecord]);
  const copyDetail=async(value:string)=>{
    try{await navigator.clipboard.writeText(value);notifyAdmin("Copiado.");}
    catch{notifyAdmin("Não foi possível copiar. Selecione o texto manualmente.","error");}
  };
  const openVersions=async(record:ManagementRecord)=>{
    setVersionsRecord(record);setVersions([]);setVersionsLoading(true);
    try{setVersions(await listManagementFileVersions(record.id));}
    catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível carregar as versões."),"error");}
    finally{setVersionsLoading(false);}
  };
  const uploadVersion=async(file:File|null)=>{
    if(!file||!versionsRecord)return;
    setVersionsLoading(true);
    try{
      await uploadManagementFileVersion(versionsRecord,file);
      setVersions(await listManagementFileVersions(versionsRecord.id));
      refresh();notifyAdmin("Nova versão salva.");
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível enviar a versão."),"error");}
    finally{setVersionsLoading(false);}
  };

  if(engineOpen)return <UnionWhatsAppEnginePage onBack={()=>setEngineOpen(false)}/>;
  return <div className="min-w-0 space-y-5">
    <PageHeader title="Central de Gestão" subtitle="Organize seus projetos, contas, sites, arquivos e campanhas em um só lugar."
      actions={<div className="flex flex-wrap items-center gap-2">
        {canManage&&activeOrganization?.is_platform_operator===true&&<AdminButton size="sm" variant="secondary" onClick={()=>setEngineOpen(true)}><Server size={16}/>Motor WhatsApp</AdminButton>}
        {canManage&&activeOrganization?.is_platform_operator===true&&<AdminButton size="sm" variant="secondary" onClick={()=>setHistoryImportOpen(true)}><Archive size={16}/>Importações de histórico</AdminButton>}
        <AdminButton size="sm" variant="tertiary" onClick={()=>setTrashOpen(true)}><Trash2 size={16}/>Lixeira</AdminButton>
      </div>}/>
    {historyImportOpen&&canManage&&activeOrganization?.is_platform_operator===true&&<HistoryImportProvisioning key={activeOrganizationId} onClose={()=>setHistoryImportOpen(false)}/>}
    {selectedSpace&&<ManagementWorkspaceTools records={records}/>}
    <AdminCard square>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
          <button type="button" onClick={()=>{setSearch("");onRouteChange(null,null);}} className="font-semibold text-primary hover:underline">Meus espaços</button>
          {selectedSpace&&<>
            <ChevronRight size={15} className="text-muted-foreground"/>
            <button type="button" onClick={()=>navigateFolder(null)} onDragOver={event=>dragOver(event,null)} onDragLeave={()=>setDragTarget(null)} onDrop={event=>dropOn(event,null)} className={(crumbs.length?"text-primary hover:underline":"font-semibold text-foreground")+(dragTarget==="root"?" rounded bg-primary/15 ring-2 ring-primary/50":"")}>{selectedSpace.name}</button>
            {crumbs.map((folder,i)=><span key={folder.id} className="inline-flex items-center gap-1">
              <ChevronRight size={15} className="text-muted-foreground"/>
              <button type="button" onDragOver={event=>dragOver(event,folder.id)} onDragLeave={()=>setDragTarget(null)} onDrop={event=>dropOn(event,folder.id)} className={(i===crumbs.length-1?"font-semibold text-foreground":"text-primary hover:underline")+(dragTarget===folder.id?" rounded bg-primary/15 ring-2 ring-primary/50":"")} onClick={()=>navigateFolder(folder.id)}>{folder.name}</button>
            </span>)}
            {!contentLoading&&<span data-testid="management-breadcrumb-count" className="ml-1 inline-flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
              <span aria-hidden="true" className="text-border">|</span>
              {folderCount} pastas · {recordCount} registros
            </span>}
          </>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedSpace&&<AdminButton variant="secondary" size="sm" onClick={()=>selectedFolder?navigateFolder(selectedFolder.parent_id):onRouteChange(null,null)}>Voltar</AdminButton>}
          {canManage&&(selectedSpace
            ? <><AdminButton size="sm" variant="primary" onClick={()=>openFolder()}><FolderPlus size={16} className="shrink-0"/>Nova pasta</AdminButton>
              {visibleFolderId&&<>
                <AdminButton size="sm" variant="tertiary" onClick={()=>uploadRef.current?.click()} loading={uploading}><Upload size={15}/>Enviar arquivo</AdminButton>
                <AdminButton size="sm" onClick={()=>openRecord()}><Plus size={15}/>Novo registro</AdminButton>
              </>}</>
            : <AdminButton size="sm" onClick={()=>openSpace()}><Plus size={15}/>Novo espaço</AdminButton>)}
          <input ref={uploadRef} className="hidden" type="file" multiple onChange={e=>void upload(e.target.files)}/>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        {selectedSpace&&<div className="relative mb-5 max-w-lg">
          <AdminInlineSearch value={search} onChange={setSearch} placeholder="Buscar em todas as pastas..." ariaLabel="Buscar registros da Central de Gestão"/>
        </div>}
        {selectedSpace&&search.trim().length>=3&&<div className="mb-4 space-y-2 border border-border bg-muted/30 p-3">
          <p className="text-xs font-semibold text-foreground">{searchLoading?"Pesquisando registros...":`${searchResults.length} resultado(s) em ${selectedSpace?"todas as pastas":"todos os espaços"}`}</p>
          {searchResults.map(result=><button key={result.id} type="button" className="flex w-full items-center gap-2 border border-border bg-card p-2 text-left text-xs hover:border-primary/40"
            onClick={()=>openDetails(result)}>
            <FileText size={15} className="text-primary"/><span className="min-w-0 flex-1 truncate font-semibold">{result.title}</span>
            <span className="text-muted-foreground">{spaces.find(sp=>sp.id===result.space_id)?.name||"Espaço"}</span>
          </button>)}
          {!searchLoading&&!searchResults.length&&<p className="py-3 text-center text-xs text-muted-foreground">Nenhum registro encontrado.</p>}
        </div>}
        {loading || contentLoading ? <AdminWorkspaceSkeleton variant="cards" rows={6} /> : !selectedSpace ? <>
          <h3 className="mb-3 text-sm font-bold text-foreground">Espaços</h3>
          <div className="grid grid-cols-1 gap-x-3 gap-y-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {spaces.map(space=>
              <div key={space.id} className="group relative min-w-0 pt-4" data-testid="management-space-folder">
                <div aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-6 w-[42%] rounded-t-md border border-b-0 border-amber-500/50 bg-[#EAB94D] transition-colors group-hover:bg-[#F4C967] dark:border-amber-600/50 dark:bg-[#B88629]"/>
                <div className="relative flex min-h-[178px] flex-col justify-between border border-amber-500/50 bg-[#F4CF69] p-4 transition-colors group-hover:bg-[#FFDC80] dark:border-amber-600/50 dark:bg-[#72521C] dark:group-hover:bg-[#815D1E]">
                  <button type="button" className="absolute inset-0 z-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    aria-label={`Abrir ${space.name}`} onClick={()=>{setSearch("");onRouteChange(space.id,null);}}/>
                  <div className="pointer-events-none relative z-10 flex items-start justify-between gap-2">
                    <div style={{backgroundColor:space.accent_color}} className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-black text-white">
                      {space.logo_path&&logoUrls[space.id]?<img className="h-full w-full rounded-full object-cover" src={logoUrls[space.id]} alt={`Logo de ${space.name}`}/>:space.icon_text||space.name.slice(0,2).toUpperCase()}
                    </div>
                  </div>
                  <div className="pointer-events-none relative z-10 mt-3 min-w-0 pb-10">
                    <p className="truncate text-sm font-bold text-amber-950 dark:text-amber-50">{space.name}{space.is_archived?" · Arquivado":""}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-amber-950/75 dark:text-amber-100/80">{space.description||"Espaço de trabalho"}</p>
                  </div>
                  {canManage&&<div className="absolute bottom-3 right-3 z-20 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-sm:opacity-100">
                    <AdminButton variant="tertiary" size="sm" className="!rounded-lg !bg-card" aria-label={`Editar espaço ${space.name}`}
                      onClick={()=>openSpace(space)}><Pencil size={14}/>Editar</AdminButton>
                    <AdminButton variant="tertiary" size="sm" className="!rounded-lg !bg-card"
                      aria-label={`${space.is_archived?"Restaurar":"Arquivar"} espaço ${space.name}`}
                      onClick={()=>void archiveSpace(space)}><Archive size={14}/>{space.is_archived?"Restaurar":"Arquivar"}</AdminButton>
                  </div>}
                </div>
              </div>)}
          </div>
          {!spaces.length&&<p className="py-12 text-center text-sm text-muted-foreground">Nenhum espaço cadastrado.</p>}
        </> : <>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
            {folderChildren.map(folder=>{
              return <div key={folder.id} className="group relative flex min-w-0 items-center gap-3 px-3 py-2.5 transition-colors hover:bg-primary/10 focus-within:bg-primary/10 data-[drop-target=true]:bg-primary/15 data-[drop-target=true]:ring-2 data-[drop-target=true]:ring-primary/50" data-testid="management-folder-row" data-drop-target={dragTarget===folder.id}
                draggable={canManage&&!moving} onDragStart={event=>startDrag(event,{type:"folder",id:folder.id,name:folder.name,currentParent:folder.parent_id})}
                onDragEnd={endDrag} onDragOver={event=>dragOver(event,folder.id)} onDragLeave={()=>setDragTarget(null)} onDrop={event=>dropOn(event,folder.id)}>
                <button type="button" onClick={()=>navigateFolder(folder.id)}
                  className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  aria-label={`Abrir pasta ${folder.name}`}/>
                <Folder size={25} fill="currentColor" fillOpacity={0.12} className="pointer-events-none relative shrink-0 text-primary"/>
                <span className="pointer-events-none relative min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{folder.name}</span>
                {canManage&&<DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="relative z-10 shrink-0 p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={`Opções de ${folder.name}`}><MoreVertical size={17}/></button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={5} collisionPadding={10} className="z-[200] min-w-40 rounded-none border-border bg-popover shadow-xl">
                    <DropdownMenuItem className="rounded-none" onSelect={()=>openFolder(folder)}><Pencil size={15}/>Renomear</DropdownMenuItem>
                    <DropdownMenuItem className="rounded-none" onSelect={()=>openMove({type:"folder",id:folder.id,name:folder.name,currentParent:folder.parent_id})}><FolderInput size={15}/>Mover</DropdownMenuItem>
                    <DropdownMenuSeparator/>
                    <DropdownMenuItem className="rounded-none" variant="destructive" onSelect={()=>void deleteFolder(folder)}><Trash2 size={15}/>Mover para lixeira</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>}
              </div>;
            })}
            {visibleRecords.map(record=>{
              const Icon=record.kind==="website"?Globe:record.kind==="account"?KeyRound:record.kind==="campaign"?Megaphone:record.kind==="link"?Link2:record.kind==="file"?File:FileText;
              return <div key={record.id} className="flex min-w-0 items-center gap-3 border border-border bg-card p-3" draggable={canManage&&!moving}
                onDragStart={event=>startDrag(event,{type:"record",id:record.id,name:record.title,currentParent:record.folder_id})} onDragEnd={endDrag}>
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={()=>openDetails(record)}>
                  <Icon size={24} className="shrink-0 text-muted-foreground"/>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{record.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{record.kind==="file"?formatFileSize(record.size_bytes):record.description||record.url||"Registro"} · {formatDate(record.created_at)}</span>
                  </span>
                </button>
                {record.url&&/^https?:\/\//i.test(record.url)&&<a className="rounded p-2 text-xs font-semibold text-primary hover:underline" href={record.url} target="_blank" rel="noopener noreferrer">Abrir</a>}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="shrink-0 p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={`Opções do registro ${record.title}`}><MoreVertical size={17}/></button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={5} collisionPadding={10} className="z-[200] min-w-40 rounded-none border-border bg-popover shadow-xl">
                    <DropdownMenuItem className="rounded-none" onSelect={()=>openDetails(record)}>
                      <Eye size={15}/>{record.kind==="file"?"Abrir arquivo":"Ver detalhes"}
                    </DropdownMenuItem>
                    {canManage&&record.kind!=="file"&&<DropdownMenuItem className="rounded-none" onSelect={()=>openRecord(record)}><Pencil size={15}/>Editar registro</DropdownMenuItem>}
                    {record.kind==="file"&&<DropdownMenuItem className="rounded-none" onSelect={()=>void openVersions(record)}><Layers size={15}/>Versões</DropdownMenuItem>}
                    {canManage&&<DropdownMenuItem className="rounded-none" onSelect={()=>openMove({type:"record",id:record.id,name:record.title,currentParent:record.folder_id})}><FolderInput size={15}/>Mover</DropdownMenuItem>}
                    {canManage&&<DropdownMenuSeparator/>}
                    {canManage&&<DropdownMenuItem className="rounded-none" variant="destructive" onSelect={()=>void deleteRecord(record)}><Trash2 size={15}/>Mover para lixeira</DropdownMenuItem>}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>;
            })}
          </div>
          {!folderChildren.length&&!visibleRecords.length&&<div className="flex flex-col items-center gap-2 py-14 text-center">
            <FolderOpen size={34} className="text-muted-foreground"/>
            <p className="text-sm font-medium text-foreground">{search?"Nada encontrado.":"Esta pasta está vazia."}</p>
            <p className="text-xs text-muted-foreground">Crie uma pasta ou adicione registros para organizar o conteúdo.</p>
          </div>}
        </>}
      </div>
    </AdminCard>
    <ManagementTrashDialog open={trashOpen} spaces={spaces} canManage={canManage}
      onClose={()=>setTrashOpen(false)} onChanged={refresh}/>
    <AdminDialog open={movingItem!==null} title={movingItem?"Mover · "+movingItem.name:"Mover item"} onClose={closeMove}
      footer={<div className="flex justify-end gap-2">
        <AdminButton variant="secondary" onClick={closeMove} disabled={moving}>Cancelar</AdminButton>
        <AdminButton onClick={()=>{if(movingItem)void moveItemTo(movingItem,moveDestination||null);}}
          loading={moving} disabled={!movingItem||!isValidDestination(movingItem,moveDestination||null)}>Mover</AdminButton>
      </div>}>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Escolha a pasta de destino. O conteúdo e as versões dos arquivos serão preservados.</p>
        <label className="block space-y-2 text-xs font-semibold text-foreground">Pasta de destino
          <select className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"
            value={moveDestination} onChange={event=>setMoveDestination(event.target.value)} disabled={moving}>
            <option value="" disabled={movingItem?.type==="record"}>Raiz do espaço</option>
            {folderDestinations.map(folder=><option key={folder.id} value={folder.id}
              disabled={!!movingItem&&!isValidDestination(movingItem,folder.id)&&movingItem.currentParent!==folder.id}>
              {folder.label}
            </option>)}
          </select>
        </label>
      </div>
    </AdminDialog>
    <AdminDialog open={dialog!==null} title={dialog==="space"?(editingSpace?"Editar espaço":"Novo espaço"):dialog==="folder"?(editingFolder?"Renomear pasta":"Nova pasta"):(editingRecord?"Editar registro":"Novo registro")}
      onClose={close} footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" onClick={close} disabled={saving}>{canManage?"Cancelar":"Fechar"}</AdminButton>{canManage&&<AdminButton onClick={()=>void save()} loading={saving} disabled={!name.trim()}>Salvar</AdminButton>}</div>}>
      <div className="space-y-4">
        <FInput label="Nome" value={name} required disabled={!canManage} onChange={e=>setName(e.target.value)} maxLength={dialog==="record"?160:100}/>
        {dialog==="space"&&<>
          <FTextarea label="Descrição" value={description} onChange={e=>setDescription(e.target.value)}/>
          <div><label className="mb-2 block text-xs font-semibold text-foreground">Logomarca (opcional)</label><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>setLogoFile(e.target.files?.[0]||null)} className="w-full rounded-lg border border-border bg-card p-2 text-xs text-foreground"/><p className="mt-1 text-xs text-muted-foreground">PNG, JPG ou WebP de até 3 MB.</p></div>
          <div className="grid grid-cols-2 gap-3">
            <FInput label="Iniciais / ícone" value={iconText} onChange={e=>setIconText(e.target.value)} maxLength={6}/>
            <div><label className="mb-2 block text-xs font-semibold text-foreground">Cor de identificação</label><input type="color" className="h-10 w-full cursor-pointer rounded border border-border bg-card" value={accent} onChange={e=>setAccent(e.target.value)}/></div>
          </div>
        </>}
        {dialog==="record"&&<>
          <div><label className="mb-2 block text-xs font-bold text-foreground">Tipo de registro</label>
            <select value={kind} disabled={!canManage} onChange={e=>setKind(e.target.value as RecordEditKind)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
              {TYPES.map(type=><option value={type.value} key={type.value}>{type.label}</option>)}
            </select></div>
          {(kind==="website"||kind==="link"||kind==="campaign"||kind==="account")&&
            <FInput label="Endereço / URL (opcional)" disabled={!canManage} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://"/>}
          {kind==="account"&&<>
            <FInput label="Usuário ou e-mail da conta" disabled={!canManage} value={accountUser} onChange={e=>setAccountUser(e.target.value)}/>
            <label className="block space-y-1 text-xs font-semibold text-foreground">Senha (opcional)
              <div className="flex gap-2"><input autoComplete="new-password" type={showSecret?"text":"password"} value={newSecret}
                onChange={e=>setNewSecret(e.target.value)} maxLength={4096} placeholder={editingRecord?"Preencha somente para substituir":"Digite a senha"}
                className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-sm"/>
                <button type="button" aria-label={showSecret?"Ocultar senha":"Mostrar senha"} onClick={()=>setShowSecret(x=>!x)}
                  className="rounded-lg border border-border px-3">{showSecret?<EyeOff size={16}/>:<Eye size={16}/>}</button></div>
            </label>
          </>}
          {kind==="website"&&<div className="grid gap-3 sm:grid-cols-2">
            <FInput label="Registrador do domínio" value={metadata.registrar||""} onChange={e=>setDetail("registrar",e.target.value)}/>
            <FInput label="Hospedagem / provedor" value={metadata.hosting||""} onChange={e=>setDetail("hosting",e.target.value)}/>
            <label className="block space-y-1 text-xs font-semibold">Renovação do domínio<input type="date" value={metadata.renewal_date||""}
              onChange={e=>setDetail("renewal_date",e.target.value)} className="h-10 w-full rounded-lg border border-border bg-card px-3"/></label>
            <label className="block space-y-1 text-xs font-semibold">Vencimento SSL<input type="date" value={metadata.ssl_expires_at||""}
              onChange={e=>setDetail("ssl_expires_at",e.target.value)} className="h-10 w-full rounded-lg border border-border bg-card px-3"/></label>
            <FInput label="Valor da renovação (R$)" value={metadata.renewal_amount||""} onChange={e=>setDetail("renewal_amount",e.target.value.replace(/[^0-9.,]/g,""))}/>
            <FInput label="DNS / observações técnicas" value={metadata.dns||""} onChange={e=>setDetail("dns",e.target.value)}/>
          </div>}
          {kind==="campaign"&&<div className="grid gap-3 sm:grid-cols-2">
            <FInput label="Plataforma" value={metadata.platform||""} onChange={e=>setDetail("platform",e.target.value)} placeholder="Instagram, Google Ads..."/>
            <FInput label="Objetivo" value={metadata.objective||""} onChange={e=>setDetail("objective",e.target.value)}/>
            <label className="block space-y-1 text-xs font-semibold">Início<input type="date" value={metadata.campaign_start||""}
              onChange={e=>setDetail("campaign_start",e.target.value)} className="h-10 w-full rounded-lg border border-border bg-card px-3"/></label>
            <label className="block space-y-1 text-xs font-semibold">Fim<input type="date" value={metadata.campaign_end||""}
              onChange={e=>setDetail("campaign_end",e.target.value)} className="h-10 w-full rounded-lg border border-border bg-card px-3"/></label>
            <FInput label="Orçamento (R$)" value={metadata.budget||""} onChange={e=>setDetail("budget",e.target.value.replace(/[^0-9.,]/g,""))}/>
            <label className="block space-y-1 text-xs font-semibold">Situação<select value={metadata.campaign_status||"Planejada"}
              onChange={e=>setDetail("campaign_status",e.target.value)} className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm">
              <option>Planejada</option><option>Ativa</option><option>Pausada</option><option>Concluída</option><option>Cancelada</option>
            </select></label>
            <div className="sm:col-span-2"><FTextarea label="Resultados / indicadores" value={metadata.result||""} onChange={e=>setDetail("result",e.target.value)}/></div>
          </div>}
          <FTextarea label="Descrição / observações" disabled={!canManage} value={description} onChange={e=>setDescription(e.target.value)}/>
        </>}
      </div>
    </AdminDialog>
    <AdminDialog open={detailRecord!==null} title={detailRecord?.title||"Detalhes do registro"} onClose={closeDetails} minimizable={false}
      footer={<div className="flex justify-end gap-2">
        <AdminButton variant="secondary" onClick={closeDetails}>Fechar</AdminButton>
        {canManage&&detailRecord&&<AdminButton onClick={()=>{closeDetails();openRecord(detailRecord);}}><Pencil size={15}/>Editar</AdminButton>}
      </div>}>
      {detailRecord&&<div className="space-y-4" data-testid="management-record-details">
        <div className="grid gap-3 sm:grid-cols-2">
          <RecordDetail label="Tipo de registro" value={TYPES.find(type=>type.value===detailRecord.kind)?.label||"Registro"}/>
          <RecordDetail label="Criado em" value={formatDate(detailRecord.created_at)}/>
          <RecordDetail label="Atualizado em" value={formatDate(detailRecord.updated_at)}/>
          <RecordDetail label="Pasta" value={folders.find(folder=>folder.id===detailRecord.folder_id)?.name||"—"}/>
        </div>
        {detailRecord.kind!=="note"&&<RecordDetail label="Endereço / URL" value={detailRecord.url}
          action={detailRecord.url&&/^https?:\/\//i.test(detailRecord.url)?<a className="shrink-0 text-xs font-semibold text-primary hover:underline" href={detailRecord.url} target="_blank" rel="noopener noreferrer">Abrir</a>:undefined}/>}
        {detailRecord.kind==="account"&&<>
          <RecordDetail label="Usuário ou e-mail" value={String(detailRecord.metadata?.username||"")}
            action={detailRecord.metadata?.username?<button type="button" className="shrink-0 rounded p-2 text-muted-foreground hover:bg-muted" aria-label="Copiar usuário" onClick={()=>void copyDetail(String(detailRecord.metadata.username))}><Copy size={16}/></button>:undefined}/>
          {canManage?<div className="space-y-1">
            <p className="text-xs font-semibold text-muted-foreground">Senha</p>
            {detailSecretLoading?<p className="text-sm text-muted-foreground">Carregando senha...</p>
              :detailSecretError?<div className="flex flex-wrap items-center gap-2"><p className="text-sm text-muted-foreground">Não foi possível carregar a senha.</p><AdminButton size="sm" variant="secondary" onClick={()=>{setDetailSecretLoading(true);setDetailSecretRetry(n=>n+1);}}>Tentar novamente</AdminButton></div>
              :detailSecret===null?<p className="text-sm text-muted-foreground">Nenhuma senha cadastrada.</p>
              :<div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-sm text-foreground">{detailSecretVisible?detailSecret:"••••••••"}</span>
                <button type="button" className="shrink-0 rounded p-2 text-muted-foreground hover:bg-muted" aria-label={detailSecretVisible?"Ocultar senha":"Mostrar senha"} onClick={()=>setDetailSecretVisible(v=>!v)}>{detailSecretVisible?<EyeOff size={16}/>:<Eye size={16}/>}</button>
                <button type="button" className="shrink-0 rounded p-2 text-muted-foreground hover:bg-muted" aria-label="Copiar senha" onClick={()=>void copyDetail(detailSecret)}><Copy size={16}/></button>
              </div>}
          </div>:<RecordDetail label="Senha" value="Acesso restrito"/>}
        </>}
        {detailRecord.kind==="website"&&<div className="grid gap-3 sm:grid-cols-2">
          <RecordDetail label="Registrador do domínio" value={String(detailRecord.metadata?.registrar||"")}/>
          <RecordDetail label="Hospedagem / provedor" value={String(detailRecord.metadata?.hosting||"")}/>
          <RecordDetail label="Renovação do domínio" value={formatDetailDate(detailRecord.metadata?.renewal_date)}/>
          <RecordDetail label="Vencimento SSL" value={formatDetailDate(detailRecord.metadata?.ssl_expires_at)}/>
          <RecordDetail label="Valor da renovação (R$)" value={String(detailRecord.metadata?.renewal_amount||"")}/>
          <RecordDetail label="DNS / observações técnicas" value={String(detailRecord.metadata?.dns||"")}/>
        </div>}
        {detailRecord.kind==="campaign"&&<div className="grid gap-3 sm:grid-cols-2">
          <RecordDetail label="Plataforma" value={String(detailRecord.metadata?.platform||"")}/>
          <RecordDetail label="Objetivo" value={String(detailRecord.metadata?.objective||"")}/>
          <RecordDetail label="Início" value={formatDetailDate(detailRecord.metadata?.campaign_start)}/>
          <RecordDetail label="Fim" value={formatDetailDate(detailRecord.metadata?.campaign_end)}/>
          <RecordDetail label="Orçamento (R$)" value={String(detailRecord.metadata?.budget||"")}/>
          <RecordDetail label="Situação" value={String(detailRecord.metadata?.campaign_status||"Planejada")}/>
          <div className="sm:col-span-2"><RecordDetail label="Resultados / indicadores" value={String(detailRecord.metadata?.result||"")}/></div>
        </div>}
        <RecordDetail label="Descrição / observações" value={detailRecord.description}/>
      </div>}
    </AdminDialog>
    <AdminDialog open={versionsRecord!==null} title={versionsRecord?"Versões · "+versionsRecord.title:"Versões"} onClose={()=>setVersionsRecord(null)}
      footer={<AdminButton variant="secondary" onClick={()=>setVersionsRecord(null)}>Fechar</AdminButton>}>
      <div className="space-y-3">
        {canManage&&<label className="block space-y-2 text-xs font-semibold">Enviar nova versão (até 25 MB)
          <input type="file" disabled={versionsLoading} onChange={e=>{void uploadVersion(e.target.files?.[0]||null);e.target.value="";}}
            className="block w-full rounded-lg border border-border p-2 text-xs"/>
        </label>}
        {versionsLoading?<LoadingState text="Carregando versões"/>:versions.length?
          versions.map(version=><div key={version.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div><p className="text-sm font-semibold">Versão {version.version_no}</p><p className="text-xs text-muted-foreground">
              {formatFileSize(version.size_bytes)} · {formatDate(version.created_at)}</p></div>
            <AdminButton size="sm" variant="secondary" onClick={()=>void openManagementFile(version.storage_path)
              .then(url=>window.open(url,"_blank","noopener,noreferrer"))
              .catch(error=>notifyAdmin(systemErrorMessage(error,"Não foi possível abrir."),"error"))}>Abrir</AdminButton>
          </div>):<p className="py-6 text-center text-sm text-muted-foreground">Nenhuma versão encontrada.</p>}
      </div>
    </AdminDialog>
  </div>;
}
