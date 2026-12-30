// These restrictions are additional to existing tenant and source permissions.
export function fiscalActionPermission(action){
 if(["direct_create","draft_save","avulsa_create","avulsa_batch_create","draft_prepare_nfe","avulsa_prepare","nfe_create"].includes(action)||/_draft_create$/.test(action))return "fiscal.drafts.create";
 if(action==="direct_save"||action==="avulsa_local_edit"||/(?:_edit_preview|_edit_save|_draft_save)$/.test(action))return "fiscal.drafts.edit";
 if(["direct_discard","draft_discard","avulsa_delete","avulsa_local_discard","remote_draft_delete"].includes(action))return "fiscal.drafts.discard";
 if(["direct_reconcile","nfse_draft_retry_unsent","avulsa_retry_unsent","nfse_draft_reconcile","avulsa_reconcile"].includes(action)||/_recovery_(?:list|link|retry)$/.test(action))return "fiscal.recovery.manage";
 if(/^(?:goods_draft|nfe)_(?:issue|process)$/.test(action))return "fiscal.issue.product";
 if(/^nfse_draft_(?:issue|process)$/.test(action))return "fiscal.issue.service";
 if(/_cancel_(?:send|process)$/.test(action))return "fiscal.events.cancel";
 if(action==="direct_download")return "fiscal.documents.download";
 return null;
}
export function fiscalEventPermission(kind){return kind==="cancel"?"fiscal.events.cancel":kind==="correct"?"fiscal.events.correct":null;}
export function fiscalActionAllowed(action,permitted){const key=fiscalActionPermission(action);return !key||permitted(key);}
