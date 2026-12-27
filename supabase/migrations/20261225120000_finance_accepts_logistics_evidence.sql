begin;
-- O anexo financeiro que reaproveita a foto da OS também pode vir das evidências da logística.
-- A sincronização de evidência de entrega (20261219232707) e a de comprovante (20261224190000) já gravam
-- o bucket 'logistics-evidence', mas a regra de consistência recusava e derrubava a criação do lançamento a receber.
-- Só amplia a regra; nenhum dado é alterado. Reversão: recriar a regra da baseline.
alter table public.financial_attachments drop constraint financial_attachments_source_media_consistency;
alter table public.financial_attachments add constraint financial_attachments_source_media_consistency check (
  (source_media_id is null and storage_bucket = 'financial-documents' and source_document_kind is null)
  or (source_media_id is not null and storage_bucket in ('service-images', 'logistics-evidence')
    and ((attachment_type = 'proof' and source_document_kind = 'payment_proof')
      or (attachment_type = 'other' and source_document_kind = 'delivery_evidence')))
);
commit;
