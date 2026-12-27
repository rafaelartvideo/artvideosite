import { useEffect, useMemo, useRef, useState } from "react";
import type { RuleSet } from "../domain/order-rules";
import { Plus, Tag, ScanLine, ClipboardPen } from "lucide-react";
import { collectProvisionalFields, fieldIsProvisional, PROVISIONAL_TEXT, readProvisionalFields, type ProvisionalField } from "../domain/order-provisional-equipment";
import { ProvisionalEquipmentPhoto } from "./OrderProvisionalEquipment";
import { AdminButton, AdminDialog, BtnPrimary, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { readSerialCodes } from "../domain/read-serial-code";
import { CatalogCombobox } from "./OrderQuickCreateModals";
import type { EquipmentTypeTechnicalField, ServiceOrderTechnicalValue } from "@/features/equipment/domain/equipment";
import { NewOrderEntryChecklist } from "@/features/checklists/presentation/NewOrderEntryChecklist";
import { DeviceCaptureBridge, type DeviceCaptureOwner } from "./DeviceCaptureBridge";
import { isOrderVideoFile, isOrderVideoImage, MAX_ORDER_VIDEOS } from "../domain/order-image";
import { isMobileDeviceType, OrderDeviceUnlockEditor } from "./OrderDeviceUnlockField";
import { OrderImageDownloadMenu, OrderImagesField, type OrderImage } from "./OrderImages";
import type { OrderImageKind } from "../domain/order-image";

export function OrderEquipmentSection({
  intakeMode = false,
  inlineReceipt = false,
  saving = false,
  disposalMode = false,
  form,
  rules,
  equipmentTypes,
  equipmentBrands,
  equipmentModels,
  editing,
  canCreate,
  canCorrectSerial = false,
  metricStepProps,
  onFieldChange,
  onCreateEquipment,
  technicalFields,
  technicalValues,
  technicalHistory,
  onTechnicalValueChange,
  images,
  onAddImages,
  onRemoveImage,
  onViewImage,
  canAddImages,
  canRemoveImages,
  showImages,
  unlockCanManage,
  unlockCanView,
  onUnlockUpdate,
  orderId,
  captureOwner,
  onCreateCatalogEntry,
}: {
  intakeMode?: boolean;
  inlineReceipt?: boolean;
  saving?: boolean;
  disposalMode?: boolean;
  form: any;
  rules: RuleSet;
  equipmentTypes: any[];
  equipmentBrands: any[];
  equipmentModels: any[];
  editing: boolean;
  canCreate: boolean;
  canCorrectSerial?: boolean;
  onFieldChange: (field: string, value: any) => void;
  onCreateEquipment: () => void;
  technicalFields: EquipmentTypeTechnicalField[];
  technicalValues: Record<string, string>;
  technicalHistory: ServiceOrderTechnicalValue[];
  onTechnicalValueChange: (fieldId: string, value: string) => void;
  images: OrderImage[];
  onAddImages: (files: FileList | File[] | null, kind?: Exclude<OrderImageKind, "solution">, captureEventId?:number) => void;
  onRemoveImage: (key: string) => void;
  onViewImage?: (image: OrderImage) => void;
  canAddImages: boolean;
  canRemoveImages: boolean | ((image: OrderImage) => boolean);
  showImages: boolean;
  unlockCanManage: boolean;
  unlockCanView: boolean;
  onUnlockUpdate: (patch: Record<string, unknown>) => void;
  orderId?: string;
  captureOwner?: DeviceCaptureOwner;
  /** Cadastro direto pelo input (equipamento, marca ou modelo), sem abrir o formulário completo. */
  onCreateCatalogEntry?: (kind: "type" | "brand" | "model", name: string) => Promise<void>;
  /** Marca a área de fotos como etapa "Registros de mídia" na medição de abertura. */
  metricStepProps?: (step: string) => Record<string, string>;
}) {
  const scannerInput = useRef<HTMLInputElement>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanError, setScanError] = useState("");
  const [scanValues, setScanValues] = useState<string[]>([]);
  const [scanValue, setScanValue] = useState("");
  const scanGeneration = useRef(0);

  const closeScanner = () => {
    scanGeneration.current += 1;
    setScanOpen(false);
    setScanBusy(false);
  };

  const readSerialCode = async (file?: File) => {
    if (!file || (editing && !canFillSerial)) return;
    const generation = ++scanGeneration.current;
    setScanOpen(true);
    setScanBusy(true);
    setScanError("");
    setScanValues([]);
    setScanValue("");
    try {
      const values = await readSerialCodes(file);
      if (generation !== scanGeneration.current) return;
      setScanValues(values);
      setScanValue(values[0]);
    } catch (error) {
      if (generation === scanGeneration.current) setScanError(error instanceof Error ? error.message : "Não foi possível ler o código.");
    } finally {
      if (generation === scanGeneration.current) setScanBusy(false);
    }
  };

  const editingOS = editing;
  const receiving = Boolean(editingOS && !disposalMode && inlineReceipt && form.equipment_provisional_fields?.length && !form.equipment_received_at);
  const canFillSerial = canCorrectSerial || (receiving && !form.serial_number_original);
  const hasPermission = (permission: string) => permission === "equipment.create" && canCreate;
  const [creatingEntry, setCreatingEntry] = useState(false);
  const inlineCreate = (kind: "type" | "brand" | "model", label: string) => (!editingOS || receiving) && canCreate && onCreateCatalogEntry
    ? { label, busy: creatingEntry, onCreate: async (text: string) => { setCreatingEntry(true); try { await onCreateCatalogEntry(kind, text); } finally { setCreatingEntry(false); } } }
    : undefined;
  const setQuickEquipment = (open: boolean) => {
    if (open) onCreateEquipment();
  };
  const upF = (field:string,value:any)=>{onFieldChange(field,value);if(field==="serial_number"){const relation=technicalFields.find(r=>r.technical_field?.field_key==="numero_serie");if(relation)onTechnicalValueChange(relation.technical_field_id,String(value||""));}};
  // All options are already loaded by the order editor; typing only filters memory.
  const typeOptions = useMemo(() => equipmentTypes.map(type => ({ id: type.id, name: type.name })), [equipmentTypes]);
  const brandOptions = useMemo(() => equipmentBrands.filter(brand => brand.equipment_type_id === form.equipment_type_id)
    .map(brand => ({ id: brand.id, name: brand.name })), [equipmentBrands, form.equipment_type_id]);
  const modelOptions = useMemo(() => equipmentModels.filter(model => model.equipment_brand_id === form.equipment_brand_id)
    .map(model => ({ id: model.id, name: model.name })), [equipmentModels, form.equipment_brand_id]);
  const historicalFields = technicalHistory
    .filter(value => !technicalFields.some(field => field.technical_field_id === value.technical_field_id))
    .map(value => ({
      technical_field_id: value.technical_field_id,
      required: false,
      sort_order: 0,
      technical_field: {
        id: value.technical_field_id,
        field_key: value.field_key_snapshot,
        label: value.label_snapshot,
        field_type: value.field_type_snapshot,
        is_active: false,
        sort_order: 0,
      },
    }));
  const serialRelation = technicalFields.find(relation => relation.technical_field?.field_key === "numero_serie" && relation.technical_field?.is_active !== false);
  const serialRequired = !disposalMode && (intakeMode || Boolean(serialRelation?.required) || (rules.fields.serial_number?.mode === "required" && rules.fields.serial_number?.stage === "create"));
  const displayedTechnicalFields = (disposalMode ? [] : [...technicalFields.filter(relation => relation.technical_field?.is_active !== false || Boolean(technicalValues[relation.technical_field_id])), ...historicalFields])
    .filter(relation => relation.technical_field?.field_key !== "numero_serie")
    .sort((first, second) => first.sort_order - second.sort_order);
  // Mostrar a série apenas para equipamentos com campo extra; preservar dados históricos.
  const showSerial = intakeMode || disposalMode || serialRequired || (technicalFields.some(relation =>
    relation.technical_field?.field_key === "numero_serie"
      && relation.technical_field?.is_active !== false
  ) || Boolean(editingOS && String(form.serial_number || form.serial_number_original || "").trim()) || (receiving && form.equipment_provisional_fields.includes("serial_number")))
    && (rules.fields.serial_number?.mode !== "hidden" || Boolean(editingOS && (form.serial_number || form.serial_number_original)));
  const showDeviceUnlock = !disposalMode && isMobileDeviceType(equipmentTypes.find(type => type.id === form.equipment_type_id)?.name)
    && (unlockCanManage || unlockCanView);
  const extraFieldCount = (showSerial ? 1 : 0) + displayedTechnicalFields.length;
  // Um campo sozinho, ou o último sem par, deve ocupar toda a largura da linha.
  const extraFieldSpanClass = (index: number) => extraFieldCount % 2 === 1 && index === extraFieldCount - 1 ? "sm:col-span-2" : "";
  const labelImages = images.filter(image => image.kind === "label");
  const otherImages = images.filter(image => image.kind !== "label");
  const provisionalAllowed = !editingOS && !intakeMode && !disposalMode;
  const pending = readProvisionalFields(form.equipment_provisional_fields);
  const awaitingIntake = !editingOS && !disposalMode && ["pickup","dropoff"].includes(form.order_intake_mode);
  const provisionalActive = provisionalAllowed && (pending.includes("receipt") || awaitingIntake);
  // Recalculate while active, including fields erased after activation and photos removed.
  const currentPending = provisionalActive ? collectProvisionalFields(form, rules, images, technicalFields, showSerial) : pending;
  const pendingKey = pending.join("|");
  const currentPendingKey = currentPending.join("|");
  useEffect(() => {
    if (provisionalActive && pendingKey !== currentPendingKey) {
      onFieldChange("equipment_provisional_fields", currentPending);
    }
  }, [provisionalActive, pendingKey, currentPendingKey, onFieldChange]);
  const isPending = (field: ProvisionalField) => !disposalMode && !form.equipment_received_at &&
    (provisionalActive ? currentPending.includes(field) : fieldIsProvisional(form, field));
  const markAll = () => {
    if (!form.equipment_type_id) return;
    onFieldChange("equipment_provisional_fields", pending.includes("receipt") ? [] : collectProvisionalFields(form, rules, images, technicalFields, showSerial));
  };

  return (
    <Section
      title={receiving ? <span className="flex flex-wrap items-center gap-x-5 gap-y-2"><span>Preencher equipamento</span><span className="normal-case tracking-normal"><FToggle label="Confirmo o recebimento físico" checked={Boolean(form.confirm_equipment_receipt)} onChange={value=>onFieldChange("confirm_equipment_receipt",value)} disabled={saving}/></span></span> : "Equipamento"}
      actions={(!editingOS || receiving) && showImages && canAddImages ? (
        <div className="hidden md:block">
          <DeviceCaptureBridge
            captureOwner={captureOwner}
            standalonePhotos={receiving}
            equipmentTypeId={receiving ? undefined : form.equipment_type_id}
            onSerial={value => { if (showSerial && (!editingOS || canFillSerial)) upF("serial_number", value); }}
            onPhoto={(file, kind, _itemId, eventId) => {
              if(eventId!==undefined&&images.some(item=>item.key===`capture-${eventId}`))return;
              const incomingVideo=isOrderVideoFile(file);
              const mediaFull=incomingVideo?images.filter(isOrderVideoImage).length>=MAX_ORDER_VIDEOS:images.filter(item=>!isOrderVideoImage(item)).length>=5;
              if(!canAddImages||mediaFull||(!incomingVideo&&!["image/jpeg","image/png","image/webp"].includes(file.type)))throw Error(incomingVideo?"Não é possível adicionar mais vídeos nesta OS.":"Não é possível adicionar mais fotos nesta OS.");
              onAddImages([file], kind, eventId);
            }}
            onRemoveCapturedPhoto={(_file,_kind,eventId)=>{
              const image=images.find(item=>item.key===`capture-${eventId}`);
              if(!image)return;
              if(!(typeof canRemoveImages==="function"?canRemoveImages(image):canRemoveImages))throw Error("Sem permissão para remover esta foto.");
              onRemoveImage(image.key);
            }}
            isCapturedPhotoPresent={(_file,_kind,eventId)=>images.some(item=>item.key===`capture-${eventId}`)}
          />
        </div>
      ) : undefined}
    >
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        <div className={(!disposalMode&&rules.fields.equipment_type_id?.mode==="hidden"&&!editingOS?"hidden ":"")+"flex min-w-0 items-end gap-2 sm:col-span-2"}>
          <div className="min-w-0 flex-1">
            <CatalogCombobox
              label="Tipo de equipamento"
              required={intakeMode||disposalMode}
              selectionOnly
              allowCreate={false}
              value={form.equipment_type_search || typeOptions.find(type => type.id === form.equipment_type_id)?.name || ""}
              selectedId={form.equipment_type_id || ""}
              options={typeOptions}
              placeholder="Digite ou selecione o equipamento..."
              emptyText="Nenhum equipamento encontrado."
              onChange={() => {}}
              onSearchTextChange={value => upF("equipment_type_search", value)}
              createOption={inlineCreate("type", "Cadastrar equipamento")}
              onSelect={option => {
                const id = option?.id || "";
                upF("equipment_type_search", "");
                if (id === (form.equipment_type_id || "")) return;
                if (provisionalAllowed && pending.length) upF("equipment_provisional_fields", awaitingIntake ? ["receipt"] : []);
                upF("equipment_type_id", id);
                upF("equipment_brand_id", "");
                upF("equipment_model_id", "");
                upF("equipment_brand_search", "");
                upF("equipment_model_search", "");
                upF("technicalValues", {});
                onUnlockUpdate({ unlock_type: "none", unlock_value: "", unlock_dirty: false, unlock_has_existing: false });
              }}
            />
          </div>
          {provisionalAllowed && form.equipment_type_id && <AdminButton variant="tertiary" onClick={markAll} disabled={awaitingIntake} aria-label={provisionalActive ? "Desativar modo sem aparelho" : "Ativar modo sem aparelho"} title={provisionalActive ? "Desativar modo sem aparelho" : "Ativar modo sem aparelho"} aria-pressed={isPending("receipt")} className="h-[42px] w-[42px] shrink-0 !p-0 aria-pressed:bg-primary/10 sm:w-auto sm:!px-3"><ClipboardPen size={18}/><span className="hidden sm:inline">{provisionalActive ? "Desativar" : "Ativar"} sem aparelho</span></AdminButton>}

          {(!editingOS || receiving) && hasPermission("equipment.create") && (
            <BtnPrimary
              className="h-[42px] w-[42px] shrink-0 justify-center !p-0 sm:w-auto sm:!px-4"
              onClick={() => setQuickEquipment(true)}
              aria-label="Criar equipamento"
              title="Criar equipamento"
            >
              <Plus size={22} className="!h-[22px] !w-[22px] shrink-0" />
              <span className="hidden sm:inline">Criar equipamento</span>
            </BtnPrimary>
          )}
        </div>

        <div className={(!disposalMode&&rules.fields.equipment_brand_id?.mode==="hidden"&&!editingOS?"hidden ":"")+"flex min-w-0 items-end gap-2"}>
          <div className="min-w-0 flex-1"><CatalogCombobox
            key={form.equipment_type_id || "no-type"}
            label="Marca"
            clearSelectionOnEmpty
            required={intakeMode||!editingOS&&rules.fields.equipment_brand_id?.mode==="required"&&rules.fields.equipment_brand_id?.stage==="create"}
            selectionOnly
            allowCreate={false}
            value={form.equipment_brand_search || brandOptions.find(brand => brand.id === form.equipment_brand_id)?.name || ""}
            selectedId={form.equipment_brand_id || ""}
            options={brandOptions}
            disabled={!form.equipment_type_id}
            placeholder={isPending("equipment_brand_id") && !form.equipment_brand_id ? PROVISIONAL_TEXT : form.equipment_type_id ? "Digite ou selecione a marca..." : "Selecione o tipo primeiro"}
            emptyText="Nenhuma marca encontrada para este equipamento."
            onChange={() => {}}
            onSearchTextChange={value=>{upF("equipment_brand_search",value);if(value.trim())upF("equipment_model_search","");}}
            createOption={inlineCreate("brand", "Cadastrar marca")}
            onSelect={option => {
              const id = option?.id || "";
              upF("equipment_brand_search", "");
              if (id === (form.equipment_brand_id || "")) return;
              upF("equipment_model_search", "");
              upF("equipment_brand_id", id);
              upF("equipment_model_id", "");
            }}
          /></div>
        </div>

        <div className={(!disposalMode&&rules.fields.equipment_model_id?.mode==="hidden"&&!editingOS?"hidden ":"")+"flex min-w-0 items-end gap-2"}>
          <div className="min-w-0 flex-1"><CatalogCombobox
            key={form.equipment_brand_id || "no-brand"}
            label="Modelo"
            clearSelectionOnEmpty
            required={intakeMode||!editingOS&&rules.fields.equipment_model_id?.mode==="required"&&rules.fields.equipment_model_id?.stage==="create"}
            selectionOnly
            allowCreate={false}
            value={form.equipment_model_search || modelOptions.find(model => model.id === form.equipment_model_id)?.name || ""}
            selectedId={form.equipment_model_id || ""}
            options={form.equipment_brand_search?.trim() ? [] : modelOptions}
            disabled={!form.equipment_brand_id && !form.equipment_brand_search?.trim()}
            placeholder={isPending("equipment_model_id") && !form.equipment_model_id ? PROVISIONAL_TEXT : form.equipment_brand_id ? "Digite ou selecione o modelo..." : "Selecione a marca primeiro"}
            emptyText="Nenhum modelo encontrado para esta marca."
            onChange={() => {}}
            onSearchTextChange={value=>upF("equipment_model_search",value)}
            createOption={inlineCreate("model", "Cadastrar modelo")}
            onSelect={option => {upF("equipment_model_search","");upF("equipment_model_id", option?.id || "");}}
          /></div>
        </div>

        {extraFieldCount > 0 && <div className="grid min-w-0 w-full grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-2">
        {showSerial && <div className={`flex min-w-0 w-full items-end gap-2 ${extraFieldSpanClass(0)}`}>
          <div className="min-w-0 w-full flex-1">
            <FInput
              label="NÚMERO DE SÉRIE"
              required={serialRequired}
              className="w-full"
              type="text"
              value={form.serial_number || ""}
              disabled={editingOS && !canFillSerial}
              onChange={(e: any) => upF("serial_number", e.target.value)}
              placeholder={isPending("serial_number") ? PROVISIONAL_TEXT : "Digite o número de série do equipamento"}
            />
          </div>

          {(!editingOS || canFillSerial) && (
            <AdminButton
              variant="secondary"
              onClick={() => scannerInput.current?.click()}
              aria-label="Escanear número de série"
              title="Escanear número de série"
              className="h-[42px] w-[42px] shrink-0 !p-0"
            >
              <ScanLine size={22} className="!h-[22px] !w-[22px] shrink-0" />
            </AdminButton>
          )}

          <input
            ref={scannerInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={event => {
              const file = event.target.files?.[0];
              event.currentTarget.value = "";
              void readSerialCode(file);
            }}
          />

          <AdminDialog
            open={scanOpen}
            onClose={closeScanner}
            title="Escanear número de série"
            description="Confira se o código corresponde à série, e não ao modelo ou a um endereço da etiqueta."
          >
            {scanBusy && <p role="status">Lendo código da foto...</p>}
            {scanError && <p role="alert" className="text-sm text-red-700">{scanError}</p>}
            {!scanBusy && scanValues.length > 1 && (
              <FSelect
                label="Códigos encontrados"
                value={scanValue}
                onChange={(event: any) => setScanValue(event.target.value)}
                options={scanValues.map(value => ({ value, label: value }))}
              />
            )}
            {!scanBusy && scanValues.length > 0 && (
              <FInput
                label="Número de série lido"
                value={scanValue}
                onChange={(event: any) => setScanValue(event.target.value)}
              />
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <AdminButton variant="secondary" onClick={closeScanner}>Cancelar</AdminButton>
              <AdminButton variant="secondary" disabled={scanBusy} onClick={() => scannerInput.current?.click()}>Outra foto</AdminButton>
              <AdminButton
                disabled={scanBusy || !scanValue.trim() || (editingOS && !canFillSerial)}
                onClick={() => {
                  if (scanBusy || !scanValue.trim() || (editingOS && !canFillSerial)) return;
                  upF("serial_number", scanValue.trim());
                  closeScanner();
                }}
              >
                Usar número
              </AdminButton>
            </div>
          </AdminDialog>
        </div>}
        {displayedTechnicalFields.map((relation, index) => {
          const field = relation.technical_field;
          if (!field) return null;
          const isCurrentField = technicalFields.some(item => item.technical_field_id === relation.technical_field_id);
          return (
            <div key={relation.technical_field_id} className={`flex min-w-0 w-full items-end gap-2 ${extraFieldSpanClass((showSerial ? 1 : 0) + index)}`}>
              <div className="min-w-0 flex-1"><FInput
                label={field.label}
                className="w-full"
                required={intakeMode||relation.required&&field.is_active!==false}
                type="text"
                inputMode={field.field_type==="number"?"decimal":undefined}
                value={technicalValues[relation.technical_field_id] || ""}
                disabled={!isCurrentField}
                placeholder={isPending(`technical:${relation.technical_field_id}`) ? PROVISIONAL_TEXT : undefined}
                onChange={(e: any) => onTechnicalValueChange(relation.technical_field_id, e.target.value)}
              /></div>
            </div>
          );
        })}
        </div>}

        {showDeviceUnlock && (
          <div className="min-w-0 w-full sm:col-span-2">
            <OrderDeviceUnlockEditor
              type={form.unlock_type || "none"}
              value={form.unlock_value || ""}
              existing={Boolean(form.unlock_has_existing)}
              editing={editing}
              orderId={editing ? orderId : undefined}
              canManage={unlockCanManage}
              canView={unlockCanView}
              onUpdate={onUnlockUpdate}
            />
          </div>
        )}

        {showImages && (
          <div {...(metricStepProps?.("media") || {})} className="min-w-0 border-t border-border pt-4 sm:col-span-2">
            <p className="mb-3 text-[10px] font-black uppercase tracking-widest text-[#0d1b2e]">Fotos da OS</p>

            <div className="grid min-w-0 grid-cols-1 items-stretch gap-3 md:grid-cols-2">
              <div className={(rules.photos.label?.mode==="hidden"&&!labelImages.length?"hidden ":"")+"h-full min-w-0 overflow-hidden rounded-xl border border-dashed border-border bg-primary-soft/70 p-3"}>
                <div className="mb-3 flex items-start justify-between gap-2 md:min-h-[74px]">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0057e7] text-white"><Tag size={16} /></span>
                    <div className="min-w-0">
                      <p className="text-sm font-black text-[#0057e7]">Foto da etiqueta{!editingOS&&rules.photos.label?.mode==="required"&&rules.photos.label?.stage==="create"&&<span className="ml-1 text-red-600">*</span>}</p>
                      <p className="mt-0.5 text-xs leading-5 text-[#5a6a82]">{editingOS?"Priorize uma foto nítida da etiqueta de identificação do equipamento.":rules.photos.label?.mode==="required"?(rules.photos.label.stage==="create"?"Obrigatória para criar a OS.":"Obrigatória ao "+(rules.photos.label.stage==="start"?"iniciar":"concluir")+" a OS."):"Opcional para esta empresa."}</p>
                    </div>
                  </div>
                  <OrderImageDownloadMenu images={labelImages} label="foto da etiqueta" />
                </div>
                {!labelImages.length && isPending("photo_label") && <div className="mb-3"><ProvisionalEquipmentPhoto kind="label" onView={onViewImage}/></div>}
                {(!provisionalActive || !isPending("photo_label") || labelImages.length > 0) && <OrderImagesField
                  embedded
                  equipmentLayout
                  images={labelImages}
                  totalCount={images.length}
                  onAdd={files => onAddImages(files, "label")}
                  onRemove={onRemoveImage}
                  onView={onViewImage}
                  canAdd={canAddImages}
                  canRemove={canRemoveImages}
                />}
              </div>

              <div className={(rules.photos.equipment?.mode==="hidden"&&!otherImages.length?"hidden ":"")+"h-full min-w-0 overflow-hidden rounded-xl border border-dashed border-border bg-card p-3"}>
                <div className="mb-3 flex items-start justify-between gap-2 md:min-h-[74px]">
                  <div className="min-w-0">
                    <p className="text-sm font-black text-[#0d1b2e]">Registros do sintoma</p>
                    <p className="mt-0.5 text-xs leading-5 text-[#5a6a82]">{intakeMode?"Confira os registros do sintoma ou da parte afetada enviados pelo cliente.":"Registre o sintoma ou a parte afetada do equipamento com fotos e vídeos."}</p>
                  </div>
                  <OrderImageDownloadMenu images={otherImages} label="registros do sintoma" />
                </div>
                {!otherImages.length && isPending("photo_equipment") && <div className="mb-3"><ProvisionalEquipmentPhoto kind="equipment" onView={onViewImage}/></div>}
                {(!provisionalActive || !isPending("photo_equipment") || otherImages.length > 0) && <OrderImagesField
                  embedded
                  equipmentLayout
                  images={otherImages}
                  totalCount={images.length}
                  onAdd={files => onAddImages(files, "equipment")}
                  onRemove={onRemoveImage}
                  onView={onViewImage}
                  canAdd={canAddImages}
                  canRemove={canRemoveImages}
                />}
              </div>
            </div>
          </div>
        )}

        {!editingOS && !isPending("receipt") && <NewOrderEntryChecklist equipmentTypeId={form.equipment_type_id} />}
      </div>
    </Section>
  );
}
