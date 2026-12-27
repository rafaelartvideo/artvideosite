import type { Dispatch, SetStateAction } from "react";
import { validateOrderResolution } from "../application/order-resolution";
import type { useOrderFormState } from "../application/useOrderFormState";
import type { useOrderCustomerSelection } from "../application/useOrderCustomerSelection";
import type { useOrderImages } from "../application/useOrderImages";
import type { useOrderPartRequests } from "../application/useOrderPartRequests";
import type { useOrderResolution } from "../application/useOrderResolution";
import type { useOrderCompletion } from "../application/useOrderCompletion";
import type { useOrdersWorkspace } from "../application/useOrdersWorkspace";
import { OrderImageLightbox } from "./OrderImages";
import { OrderResolutionPage } from "./OrderResolutionPage";
import { OrderCompletionModal } from "./OrderCompletionModal";
import { QuickEquipmentModal } from "./OrderQuickCreateModals";
import { QuickCustomerModal } from "./QuickCustomerModal";
import { PartRequestModal } from "./PartRequestModal";
import {
  PartCustodyModal,
  ReviewPartRequestModal,
  TestResultModal,
} from "./PartRequestModals";

type Toast = { msg: string; type: "success" | "error" };

type Props = {
  initialIntake?: import("../intake/order-intake.repository").IntakePrefill | null;
  detail: any;
  saving: boolean;
  canRotateOrderImages?: boolean;
  workspace: ReturnType<typeof useOrdersWorkspace>;
  formState: ReturnType<typeof useOrderFormState>;
  customers: ReturnType<typeof useOrderCustomerSelection>;
  images: ReturnType<typeof useOrderImages>;
  resolution: ReturnType<typeof useOrderResolution>;
  completion: ReturnType<typeof useOrderCompletion>;
  completionPreparing?: boolean;
  completionPrepareError?: string;
  onRetryCompletionPreparation?: () => void;
  onCancelCompletionPreparation?: () => void;
  partRequests: ReturnType<typeof useOrderPartRequests>;
  onSelectCustomer: (customer: any) => void;
  setToast: Dispatch<SetStateAction<Toast | null>>;
  formatCurrency: (value: number) => string;
};

function appendUniqueById(current: any[], item?: any | null) {
  if (!item?.id || current.some(existing => existing?.id === item.id)) return current;
  return [...current, item];
}

export function OrderWorkflowModals({
  initialIntake, detail, saving, canRotateOrderImages = false, workspace, formState, customers, images, resolution, completion, completionPreparing = false,
  completionPrepareError = "", onRetryCompletionPreparation, onCancelCompletionPreparation,
  partRequests, onSelectCustomer: selectCustomer, setToast, formatCurrency,
}: Props) {
  const {
    setEquipmentTypes, setEquipmentBrands, setEquipmentModels,
  } = workspace;
  const {
    quickEquipment, setQuickEquipment, quickCustomer, setQuickCustomer,
    form, setForm, whatsAppDismissal,
  } = formState;
  const {
    orderImages, solutionImages, viewImage, setViewImage, addSolutionImages,
    removeSolutionImage, saveDraftImageRotation,
  } = images;
  const {
    inventoryItems, solveOpen, setSolveOpen, solveDraft, setSolveDraft,
    saveOrderSolution,
  } = resolution;
  const {
    selectedPartRequest, partApprovalOpen, partRejectionOpen,
    approvalQuantities, partReviewNotes, setPartReviewNotes,
    partReviewSubmitting, partRequestOpen, partRequestInventory,
    partRequestInventoryLoading, partRequestInventoryError,
    selectedPartRequestItems, partRequestSearch, setPartRequestSearch,
    partRequestNotes, setPartRequestNotes, partRequestPurpose,
    setPartRequestPurpose, partRequestSubmitting, selectPartRequestItem,
    updatePartRequestQuantity, removePartRequestItem, closePartRequestModal,
    submitPartRequest, updateApprovalQuantity, closePartReview,
    approvePartRequest, rejectPartRequest, deliveryOpen,
    selectedDeliveryRequest, deliverySubmitting, custodyAction,
    custodyQuantities, setCustodyQuantities, closeDeliveryRequest,
    submitCustodyAction, testResultOpen, selectedTestRequest, testResultRows,
    setTestResultRows, testResultSubmitting, getTestPendingQuantity,
    closeTestResult, submitTestResults,
  } = partRequests;

  // Strip CPF/CNPJ punctuation from the search value. QuickCustomerModal
  // already formats these values through its CPF and CNPJ field controls.
  const searchText = customers.customerSearch.trim();
  const documentDigits = /^[\d.\-/\s]+$/.test(searchText)
    ? searchText.replace(/\D/g, "") : "";
  const initialCustomerValues = documentDigits.length === 11
    ? { customerType: "PF" as const, document: documentDigits }
    : documentDigits.length === 14
      ? { customerType: "PJ" as const, cnpj: documentDigits }
      : undefined;

  return <>
      {quickEquipment && <QuickEquipmentModal
        onClose={() => setQuickEquipment(false)}
        technicalFields={workspace.technicalFields}
        technicalFieldLinks={workspace.technicalFieldLinks}
        equipmentTypes={workspace.equipmentTypes}
        equipmentBrands={workspace.equipmentBrands}
        equipmentModels={workspace.equipmentModels}
        initialTypeId={form.equipment_type_id}
        initialBrandId={form.equipment_brand_search.trim()?undefined:form.equipment_brand_id}
        initialBrandName={form.equipment_brand_search.trim() || (initialIntake&&!form.equipment_brand_id?initialIntake.payload.brand_name||initialIntake.payload.brand_text:undefined)}
        initialModelId={form.equipment_brand_search.trim()||form.equipment_model_search.trim()?undefined:form.equipment_model_id}
        initialModelName={form.equipment_model_search.trim() || (initialIntake&&!form.equipment_model_id?initialIntake.payload.model:undefined)}
        onSaved={({ type, brand, model }) => {
          setEquipmentTypes(current => appendUniqueById(current, type));
          setEquipmentBrands(current => appendUniqueById(current, brand));
          setEquipmentModels(current => appendUniqueById(current, model));
          setForm(current => {
            const typeChanged = current.equipment_type_id !== type.id;
            return {
              ...current,
              equipment_type_id: type.id,
              equipment_brand_id: brand?.id || "",
              equipment_model_id: model?.id || "",
              equipment_brand_search: "", equipment_model_search: "",
              technicalValues: typeChanged ? {} : current.technicalValues,
            };
          });
          void workspace.reloadWorkspace();
        }}
      />}
      {quickCustomer && <QuickCustomerModal
        initialValues={initialIntake?.customerDraft?.values||initialCustomerValues}
        initialAddress={initialIntake?.customerDraft?.address}
        initialWhatsappFromConversation={Boolean(initialIntake?.customerDraft)}
        onClose={() => setQuickCustomer(false)}
        onSaved={selectCustomer}
        onCreatedWithoutValidation={whatsAppDismissal.set}
      />}
      <OrderResolutionPage
        open={solveOpen}
        detail={detail}
        solveDraft={solveDraft}
        setSolveDraft={setSolveDraft}
        inventoryItems={inventoryItems}
        orderImages={orderImages}
        solutionImages={solutionImages}
        onAddSolutionImages={addSolutionImages}
        onRemoveSolutionImage={removeSolutionImage}
        saving={saving}
        onClose={() => setSolveOpen(false)}
        onViewImage={setViewImage}
        onSubmit={() => {
          const validationError = validateOrderResolution(solveDraft, inventoryItems);
          if (validationError) {
            setToast({ msg: validationError, type: "error" });
            return;
          }
          void saveOrderSolution(detail.id);
        }}
      />
      <OrderCompletionModal detail={detail} usedItems={completion.usedItems} completion={completion} saving={saving}
        preparing={completionPreparing} preparingError={completionPrepareError}
        onRetryPreparing={onRetryCompletionPreparation} onCancelPreparing={onCancelCompletionPreparation}
        formatCurrency={formatCurrency} />
      {viewImage && <OrderImageLightbox image={viewImage} onClose={() => setViewImage(null)}
        onSaveRotation={!saving && viewImage.file && !viewImage.mediaId && (viewImage.kind === "solution" ? solveOpen : canRotateOrderImages)
          ? file => saveDraftImageRotation(viewImage.key, file) : undefined} />}
      {partRequestOpen && detail && (
        <PartRequestModal orderId={detail.id} orderNumber={detail.os_number} inventoryItems={partRequestInventory} inventoryLoading={partRequestInventoryLoading} inventoryError={partRequestInventoryError} selectedItems={selectedPartRequestItems} search={partRequestSearch} notes={partRequestNotes} purpose={partRequestPurpose} submitting={partRequestSubmitting} onPurposeChange={setPartRequestPurpose} onSearchChange={setPartRequestSearch} onNotesChange={setPartRequestNotes} onSelect={selectPartRequestItem} onQuantityChange={updatePartRequestQuantity} onRemove={removePartRequestItem} onClose={closePartRequestModal} onSubmit={() => void submitPartRequest(detail.id)} />
      )}
      {partApprovalOpen && selectedPartRequest && detail && <ReviewPartRequestModal request={selectedPartRequest} orderNumber={detail.os_number} rejection={false} approvalQuantities={approvalQuantities} notes={partReviewNotes} submitting={partReviewSubmitting} onNotesChange={setPartReviewNotes} onQuantityChange={updateApprovalQuantity} onClose={closePartReview} onSubmit={approvePartRequest} />}
      {partRejectionOpen && selectedPartRequest && detail && <ReviewPartRequestModal request={selectedPartRequest} orderNumber={detail.os_number} rejection={true} approvalQuantities={approvalQuantities} notes={partReviewNotes} submitting={partReviewSubmitting} onNotesChange={setPartReviewNotes} onQuantityChange={updateApprovalQuantity} onClose={closePartReview} onSubmit={rejectPartRequest} />}
      {deliveryOpen && selectedDeliveryRequest && <PartCustodyModal request={selectedDeliveryRequest} action={custodyAction} quantities={custodyQuantities} submitting={deliverySubmitting} onQuantitiesChange={setCustodyQuantities} onClose={closeDeliveryRequest} onSubmit={() => void submitCustodyAction()} />}
      {testResultOpen && selectedTestRequest && <TestResultModal request={selectedTestRequest} rows={testResultRows} submitting={testResultSubmitting} getPendingQuantity={getTestPendingQuantity} onRowsChange={setTestResultRows} onClose={closeTestResult} onSubmit={submitTestResults} />}
  </>;
}
