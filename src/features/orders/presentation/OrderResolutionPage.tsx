import type { Dispatch, SetStateAction } from "react";
import { requiredAt, type RuleSet } from "../domain/order-rules";
import { isOrderVideoImage, MAX_ORDER_VIDEOS, ORDER_VIDEO_ACCEPT } from "../domain/order-image";
import { Camera, Upload } from "lucide-react";
import { AdminSectionEmpty,
  AdminButton,
  AdminPage,
  AdminStickyToolbar,
  BtnPrimary,
  BtnSecondary,
  Section,
} from "@/shared/ui/admin/AdminLayout";
import { FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { capitalizeSentenceStarts } from "../domain/capitalize-sentence-starts";
import { UnionQuoteAiActions, UnionQuoteAiUsage } from "./UnionQuoteAiActions";
import { InfoRow } from "./OrderDetailsContent";
import { OrderResolutionCommercialItems } from "./OrderResolutionCommercialItems";
import {
  OrderImageThumb,
  type OrderImage,
} from "./OrderImages";

export function OrderResolutionPage({
  open,
  detail,
  solveDraft,
  setSolveDraft,
  inventoryItems,
  orderImages,
  solutionImages,
  onAddSolutionImages,
  onRemoveSolutionImage,
  saving,
  onClose,
  onSubmit,
  onViewImage,
}: {
  open: boolean;
  detail: any;
  solveDraft: any;
  setSolveDraft: Dispatch<SetStateAction<any>>;
  inventoryItems: any[];
  orderImages: OrderImage[];
  solutionImages: OrderImage[];
  onAddSolutionImages: (files: FileList | null, keyPrefix?: string) => void;
  onRemoveSolutionImage: (key: string) => void;
  saving: boolean;
  onClose: () => void;
  onSubmit: () => void;
  onViewImage: (image: OrderImage) => void;
}) {
  if (!open || !detail) return null;
  const ruleFields = (detail.order_rules_snapshot as RuleSet | null)?.fields;
  const diagnosisVisible = ruleFields?.diagnosis?.mode !== "hidden";
  const solutionVisible = ruleFields?.solution?.mode !== "hidden";
  const diagnosisRequired = ruleFields?.diagnosis ? requiredAt(ruleFields.diagnosis,"finish") : true;
  const solutionRequired = ruleFields?.solution ? requiredAt(ruleFields.solution,"finish") : true;
  const technicalValues = Array.isArray(detail.technical_values) ? detail.technical_values : [];
  const diagnosis = String(solveDraft.diagnosis || "");
  const solution = String(solveDraft.solution || "");
  const looseParts = String(solveDraft.looseParts || "");
  const solutionVideoCount = solutionImages.filter(image => isOrderVideoImage(image)).length;
  const solutionPhotoCount = solutionImages.length - solutionVideoCount;

  return (
<AdminPage open={true} onClose={onClose} breadcrumb="Ordens de Serviço" title="Solucionar OS" subtitle="Diagnóstico, solução e produtos utilizados" maxW="max-w-5xl">
        <div className="p-5 space-y-5">
          <Section title="Informações da OS">
            <div className="grid sm:grid-cols-2 gap-3">
              <InfoRow label="Nº da OS" value={detail.os_number} />
              <InfoRow label="Equipamento" value={(detail.equipment_type as any)?.name || "—"} />
              <InfoRow label="Marca" value={(detail.equipment_brand as any)?.name || (detail.brand as any)?.name || "—"} />
              <InfoRow label="Modelo" value={(detail.equipment_model as any)?.name || "—"} />
              {technicalValues.map((value: any) => <InfoRow key={value.id || value.technical_field_id} label={value.label_snapshot} value={value.value_text ?? (value.value_number == null ? "—" : String(value.value_number))} />)}
              <InfoRow label="Nº de série" value={detail.serial_number || "—"} />
            </div>
          </Section>

          <Section title="Descrição do problema">
            {detail.customer_notes ? <p className="text-sm text-[#0d1b2e] whitespace-pre-line">{detail.customer_notes}</p> : <AdminSectionEmpty>Nenhuma descrição do problema registrada.</AdminSectionEmpty>}
          </Section>

          {diagnosisVisible && <Section title="Diagnóstico">
            <div className="space-y-1">
              <FTextarea aria-label="Diagnóstico" required={diagnosisRequired} autoCapitalize="sentences"
                value={diagnosis} onChange={(e: any) => { const value = capitalizeSentenceStarts(String(e?.target?.value ?? "")); setSolveDraft(current => ({ ...current, diagnosis: value })); }} rows={5} />
              <p className="text-right text-[11px] tabular-nums text-muted-foreground">{diagnosis.length} caracteres</p>
              {detail.organization_id && detail.id && <UnionQuoteAiActions context="resolution"
                organizationId={detail.organization_id} orderId={detail.id} field="diagnosis"
                currentText={diagnosis} diagnosisText={diagnosis}
                onApply={text => setSolveDraft(current => ({ ...current, diagnosis: text }))} />}
            </div>
          </Section>}

          {solutionVisible && <Section title="Solução">
            <div className="space-y-1">
              <FTextarea aria-label="Solução" required={solutionRequired} autoCapitalize="sentences"
                value={solution} onChange={(e: any) => { const value = capitalizeSentenceStarts(String(e?.target?.value ?? "")); setSolveDraft(current => ({ ...current, solution: value })); }} rows={5} />
              <p className="text-right text-[11px] tabular-nums text-muted-foreground">{solution.length} caracteres</p>
              {detail.organization_id && detail.id && <UnionQuoteAiActions context="resolution"
                organizationId={detail.organization_id} orderId={detail.id} field="proposed_solution"
                currentText={solution} diagnosisText={diagnosis}
                onApply={text => setSolveDraft(current => ({ ...current, solution: text }))} />}
            </div>
          </Section>}
          {detail.organization_id && <UnionQuoteAiUsage organizationId={detail.organization_id} />}

          <OrderResolutionCommercialItems organizationId={String(detail.organization_id || "")} orderId={String(detail.id || "")}/>

          <Section title="Peças avulsas">
            <FTextarea
              aria-label="Peças avulsas"
              value={looseParts}
              onChange={(e: any) => { const value = String(e?.target?.value ?? ""); setSolveDraft(current => ({ ...current, looseParts: value })); }}
              rows={4}
              placeholder="Ex.: conector HDMI, cabo, parafuso, componente reaproveitado..."
            />
            <p className="mt-1 text-right text-[10px] font-semibold text-[#7c899c]">{looseParts.length} caracteres</p>
          </Section>


          <Section title="Produtos utilizados">
            {solveDraft.directStock&&<p className="mb-3 text-xs text-muted-foreground">Baixa direta: os produtos abaixo serão retirados do estoque ao salvar a solução, sem solicitação. Confirme os itens e o saldo disponível.</p>}
            <div className="space-y-3">
              {solveDraft.usedItems.length === 0 ? <AdminSectionEmpty>{solveDraft.directStock?"Nenhum produto comercial nesta OS.":"Nenhuma peça aprovada para esta OS."}</AdminSectionEmpty> : solveDraft.usedItems.map((item: any) => {
                const stockItem = inventoryItems.find(entry => entry.id === item.inventory_item_id);
                const available = Number(stockItem?.quantity ?? 0);
                const requested = Number(item.quantity || 0);
                const approved = Number(item.approved_quantity ?? requested);
                const prewithdrawn = Number(item.prewithdrawn_quantity ?? 0);
                const stockRequired = solveDraft.directStock?requested:0;
                const invalid = requested <= 0 || requested > approved || stockRequired > available;
                return (
                  <div key={item.inventory_item_id} className="rounded-xl border border-[#0d1b2e]/10 bg-[#f8fafc] p-3">
                    <div className="flex items-start gap-3">
                      <div className="flex-1">
                        <p className="font-semibold text-sm text-[#0d1b2e]">{item.name}</p>
                        <p className="text-[11px] text-[#5a6a82]">{requested} {item.unit || stockItem?.unit || "un"} {solveDraft.directStock?"a baixar":"recebidas"}{solveDraft.directStock?` · Disponível: ${available} un`:""}</p>
                        {!solveDraft.directStock && prewithdrawn > 0 && <p className="mt-1 text-[10px] font-bold text-violet-700">{prewithdrawn} {item.unit || stockItem?.unit || "un"} já em custódia do técnico</p>}
                        {invalid && <p className="mt-1 text-[10px] font-bold text-red-600">Estoque insuficiente</p>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>

          <Section title="Imagens da OS">
            {orderImages.length > 0 ? <div className="flex flex-wrap gap-3">{orderImages.map(image => <OrderImageThumb key={image.key} image={image} onView={() => onViewImage(image)} />)}</div> : <AdminSectionEmpty>Nenhuma imagem da OS cadastrada.</AdminSectionEmpty>}
          </Section>

          <Section title="Imagens da solução">
            <div className="flex items-center justify-between gap-3 mb-3">
              <p className="text-xs text-[#5a6a82]">{solutionPhotoCount}/5 imagens · {solutionVideoCount}/{MAX_ORDER_VIDEOS} vídeos</p>
              <div className="flex items-center gap-2 flex-wrap">
                <AdminButton variant="secondary" size="sm" disabled={saving || (solutionPhotoCount >= 5 && solutionVideoCount >= MAX_ORDER_VIDEOS)} onClick={() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp," + ORDER_VIDEO_ACCEPT;
                  input.multiple = true;
                  input.onchange = (event: any) => {
                    onAddSolutionImages(event.target.files as FileList | null, "solution");
                  };
                  input.click();
                }} className="border-[#0057e7]/30 text-[#0057e7] hover:bg-[#0057e7]/5"><Upload size={13} /> Adicionar imagens ou vídeos</AdminButton>
                <AdminButton variant="secondary" size="sm" disabled={saving || (solutionPhotoCount >= 5 && solutionVideoCount >= MAX_ORDER_VIDEOS)} onClick={() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = "image/*,video/*";
                  input.capture = "environment";
                  input.onchange = (event: any) => {
                    onAddSolutionImages(event.target.files as FileList | null, "solution-cam");
                  };
                  input.click();
                }} className="border-[#0057e7]/30 text-[#0057e7] hover:bg-[#0057e7]/5"><Camera size={13} /> Abrir câmera</AdminButton>
              </div>
            </div>
            {solutionImages.length > 0 ? <div className="flex flex-wrap gap-3">{solutionImages.map(image => <OrderImageThumb key={image.key} image={image} onRemove={() => onRemoveSolutionImage(image.key)} onView={() => onViewImage(image)} />)}</div> : <AdminSectionEmpty>Nenhuma imagem adicionada para a solução.</AdminSectionEmpty>}
          </Section>
        </div>
        <AdminStickyToolbar className="justify-end">
          <BtnSecondary onClick={onClose} disabled={saving}>Cancelar</BtnSecondary>
          <BtnPrimary onClick={onSubmit} disabled={Boolean(solveDraft.directStock&&solveDraft.usedItems.some((item:any)=>Number(item.quantity)>Number(inventoryItems.find(entry=>entry.id===item.inventory_item_id)?.quantity??0)))} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>
        </AdminStickyToolbar>
      </AdminPage>
  );
}
