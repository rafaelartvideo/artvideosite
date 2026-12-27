import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
const list=read("src/features/registrations/presentation/TabRegistrations.tsx");
const card=read("src/features/customers/presentation/CustomerRegistrationCard.tsx");
const sales=read("src/features/sales/presentation/TabSales.tsx");
const checkout=read("src/features/sales/presentation/SalesCheckoutDialog.tsx");
const agenda=read("src/features/appointments/presentation/TabAgenda.tsx");
test("customers use the progressive registration table with avatars and quick actions",()=>{
  assert.match(list,/const customerTable = !platformUsersOnly && roleFilter === "customer"/);
  assert.match(list,/<CustomerRegistrationAvatar name=\{item.name\} photoUrl=\{customerPhotoUrls\[item.id\]\}/);
  assert.match(list,/<CustomerRegistrationActions item=\{item\}/);
  assert.match(list,/<AdminProgressiveTable/);
  assert.match(list,/<table className=\{customerTable\?/);
  assert.doesNotMatch(list,/<CustomerRegistrationCard/);
  assert.match(card,/failedUrl!==photoUrl/);
  assert.match(card,/initials\(name\)/);
});
test("registration photos use private stored files in bounded batches",()=>{
  const photos=read("src/features/registrations/infrastructure/registration-photo.repository.ts");
  assert.match(photos,/\.from\("registration_photos"\)\.select\("entity_id,storage_path"\)\.eq\("organization_id",org\)\.in\("entity_id",ids\)/);
  assert.match(photos,/createSignedUrls\(rows.map/);
  assert.match(list,/index \+= 50/);
  assert.match(list,/\["registration-photo-list", activeOrganizationId, user\?\.id, ids\]/);
  assert.match(list,/invalidateQueries\(\{queryKey:\["registration-photo-list",activeOrganizationId\]\}\)/);
});
test("progressive table keeps count strip opt-in by legend or CRM fade",()=>{
  const table=read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  assert.match(table,/\(Boolean\(legend\) \|\| fadeBottom\) && countLabel && <div/);
  assert.match(table,/fadeBottom=false/);
  assert.match(table,/IntersectionObserver/);
  assert.match(table,/Voltar ao topo/);
});
test("row actions open existing dialogs without navigating away",()=>{
  assert.match(card,/notifyPhoneCallIntegration\(phone,undefined,item.organization_id\)/);
  assert.match(card,/<WhatsAppContactAction/);
  for(const kind of ["order","sale","appointment"])assert.ok(card.includes('launch("'+kind+'")'));
  assert.match(card,/<CustomerActionDialogs/);
  assert.match(card,/organizationId=\{item.organization_id\} customerId=\{customerId\}/);
  assert.doesNotMatch(card,/useNavigate|navigate\(/);
});
test("sales and appointment lookups validate customer within the selected company",()=>{
  assert.ok(sales.includes('(embeddedCustomer?.organizationId||crmParams.get("organization"))===organizationId'));
  assert.ok(sales.includes('.eq("organization_id",organizationId).eq("id",crmCustomerId!)'));
  assert.ok(checkout.includes("proposal?.customer || initialCustomer || null"));
  assert.ok(agenda.includes('params.get("organization")!==organizationId'));
  assert.ok(agenda.includes('.eq("organization_id",organizationId).eq("id",customerId)'));
  assert.ok(agenda.includes("newAppointmentRef.current.selectCustomer(data)"));
});

test("customer links and WhatsApp photos reuse existing authorized data without querying the engine",()=>{
  const sql=read("supabase/migrations-archive/20261207135011_crm_customer_links_and_saved_contact_avatars.sql");
  const edge=read("supabase/functions/union-crm-customer-avatars/index.ts");
  const photos=read("src/features/registrations/infrastructure/registration-photo.repository.ts");
  assert.match(sql,/'legacy_customer_id', entity\.legacy_customer_id/);
  assert.match(sql,/union_whatsapp_conversations c/);
  assert.match(sql,/a\.account_phone=i\.account_phone and a\.chat_jid=i\.chat_jid/);
  assert.match(sql,/revoke all on function public\.crm_saved_avatar_paths_v1\(uuid,text\[\]\) from public,anon,authenticated/);
  assert.match(sql,/left join public\.crm_saved_avatar_paths_v1/);
  assert.match(edge,/scoped\.auth\.getUser/);
  assert.match(edge,/p\.permission_key==="customers\.view"/);
  assert.match(edge,/\.eq\("organization_id",org\)\.in\("id",ids\)/);
  assert.match(edge,/createSignedUrls\(files,3600\)/);
  assert.doesNotMatch(edge,/signedBridge|cachedWhatsAppAvatar|fetch\(/);
  assert.match(photos,/return \{\.\.\.data\.photos,\.\.\.manual\}/);
  assert.match(card,/!text-primary/);
  assert.match(card,/text-emerald-700/);
});
test("journey includes equipment, appointments and only explicitly linked WhatsApp conversations",()=>{
  const journey=read("src/features/customers/presentation/CustomerJourney.tsx");
  for(const table of ["appointments","customer_equipments","union_whatsapp_protocols"])assert.ok(journey.includes('from("'+table+'")'));
  assert.match(journey,/in\("conversation_id",conversationIds\)/);
  assert.match(journey,/Date\.parse\(p\.opened_at\)<since/);
});

test("relationship metadata and manual tasks are scoped to the active company and existing customer",()=>{
  const sql=read("supabase/migrations-archive/20261207135608_crm_customer_relationship_and_manual_activities.sql");
  const ui=read("src/features/customers/presentation/CustomerRelationshipSection.tsx");
  const details=read("src/features/registrations/presentation/RegistrationDetails.tsx");
  assert.match(sql,/alter table public\.crm_customer_relationships enable row level security/);
  assert.match(sql,/alter table public\.crm_customer_activities enable row level security/);
  assert.match(sql,/e\.id=p_entity and e\.organization_id=p_org and r\.role='customer'/);
  assert.match(sql,/update\(title,kind,due_at,status\)/);
  assert.match(ui,/activeOrganizationId===organizationId/);
  assert.match(ui,/\.eq\("organization_id",organizationId\)\.eq\("entity_id",entityId\)/);
  assert.match(details,/<CustomerRelationshipSection/);
  assert.match(details,/<CustomerRegistrationActions item=\{selected\}/);
});
test("manual leads preserve existing WhatsApp opportunities and require a reason for loss",()=>{
  const sql=read("supabase/migrations-archive/20261207135801_crm_manual_leads_pipeline.sql");
  const ui=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
  assert.match(sql,/enable row level security/);
  assert.match(sql,/stage<>'lost' or char_length\(btrim\(loss_reason\)\)>=2/);
  assert.match(ui,/listFutureOpportunities\(organizationId/);
  assert.match(ui,/useProgressiveItemsQuery/);
  assert.match(ui,/AdminProgressiveTable/);
  assert.match(ui,/\.eq\("organization_id",organizationId\)\.eq\("id",editing.id\)\.eq\("stage",editing.stage\)/);
  assert.doesNotMatch(ui,/\.from\("union_whatsapp_future_opportunities"\)\.insert/);
  assert.match(list,/<CrmLeadsWorkspace/);
});

test("manual lead edits preserve the existing record and reject stale updates",()=>{
  const ui=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
  assert.match(ui,/editingDetails\?await supabase\.from\("crm_manual_leads"\)\.update\(values\)/);
  assert.match(ui,/\.eq\("organization_id",organizationId\)\.eq\("id",editingDetails.id\)\.eq\("updated_at",editingDetails.updated_at\)/);
  assert.match(ui,/editingDetails\?"Lead atualizado\."/);
});

test("lead conversion links the same company customer, preserves lead history and prevents reassignment",()=>{
  const sql=read("supabase/migrations-archive/20261207141136_crm_manual_lead_customer_conversion.sql");
  const ui=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
  const journey=read("src/features/customers/presentation/CustomerJourney.tsx");
  assert.match(sql,/private\.crm_customer_relationship_allowed\(new\.organization_id,new\.customer_entity_id,true\)/);
  assert.match(sql,/e\.organization_id=new\.organization_id/);
  assert.match(sql,/new\.customer_entity_id is distinct from old\.customer_entity_id/);
  assert.match(sql,/new\.converted_by=auth\.uid\(\)/);
  assert.match(ui,/\.eq\("organization_id",organizationId\)\.eq\("id",converting.id\)\.is\("customer_entity_id",null\)/);
  assert.match(ui,/listRegistrationsPage\(\{organizationId,page:1,pageSize:15,role:"customer"/);
  assert.match(list,/onCreateCustomer=\{canCreate&&onRouteChange/);
  assert.match(list,/\.eq\("organization_id",conversion.org\)\.eq\("id",conversion.id\)\.is\("customer_entity_id",null\)/);
  assert.match(journey,/\.eq\("organization_id",org\)\.eq\("customer_entity_id",entityId\)/);
});
test("commercial Kanban uses the loaded progressive rows and the same stage editor",()=>{
  const ui=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
  assert.match(ui,/view==="kanban"\?<AdminProgressiveTable/);
  assert.match(ui,/filter\(l=>l\.stage===s\.value\)/);
  assert.match(ui,/Os totais de cada coluna representam somente os registros carregados/);
  assert.match(ui,/setNextStage\(l\.stage\)/);
});

test("customer quick dialogs preserve the selected customer, company and separate sale cart",()=>{
  const dialogs=read("src/features/customers/presentation/CustomerActionDialogs.tsx");
  assert.match(dialogs,/activeOrganizationId!==context.organizationId/);
  assert.match(dialogs,/initialCustomerId=\{context.customerId\}/);
  assert.match(dialogs,/detailOnly embeddedCreate/);
  assert.match(dialogs,/<NewAppointmentDialog/);
  assert.match(dialogs,/\.eq\("organization_id",organizationId\)\.eq\("id",customerId\)/);
  assert.match(dialogs,/<EmbeddedSales embeddedCustomer=/);
  assert.match(sales,/const cartStorageKey = !embeddedCustomer/);
  assert.match(sales,/if\(embeddedCustomer\)onEmbeddedComplete/);
});
test("manual registration photos are only editable for employee roles",()=>{
  const editor=read("src/features/registrations/presentation/RegistrationEditor.tsx");
  const supplier=read("src/features/registrations/presentation/SupplierQuickCreateDialog.tsx");
  assert.match(editor,/form.roles.includes\("employee"\) && onPhotoChange && <RegistrationPhotoField/);
  assert.match(list,/if\(photoFile&&form.roles.includes\("employee"\)\)/);
  assert.doesNotMatch(supplier,/saveRegistrationPhoto|onPhotoChange/);
});

test("manual employee photo uploads are enforced by the existing storage write gate",()=>{
  const sql=read("supabase/migrations-archive/20261207141951_registration_manual_photos_employee_only.sql");
  assert.match(sql,/r\.role='employee' and r\.is_active/);
  assert.match(sql,/private\.can_write_registration_photo\(e\.organization_id,e\.id\)/);
  assert.match(sql,/storage\.foldername\(objects\.name\)/);
});
test("dynamic segments include active unclassified customers and enforce finance permission for recency",()=>{
  const ui=read("src/features/customers/presentation/CrmSegmentsWorkspace.tsx");
  const sql=read("supabase/migrations-archive/20261214181153_crm_saved_segments_dynamic_audiences.sql");
  assert.match(list,/<CrmSegmentsWorkspace/);
  assert.match(ui,/activeOrganizationId===organizationId/);
  assert.match(ui,/rpc\("crm_segment_audience",\{p_org:organizationId,p_lifecycle:lifecycle,p_origin:origin,p_tag:filters.tag,p_search:filters.search,p_recency:effectiveRecency\}/);
  assert.match(ui,/useProgressiveItemsQuery/);
  assert.match(sql,/with \(security_invoker=true\)/);
  assert.match(sql,/p.is_active and private\.crm_customer_relationship_allowed/);
  assert.match(sql,/c.organization_id=p_org/);
  assert.match(sql,/c.tags @> array\[p_tag\]/);
  assert.match(sql,/private\.can_access_finance\(p_org,'finance.receivables.view'\)/);
  assert.match(sql,/alter table public\.crm_saved_segments enable row level security/);
  assert.match(ui,/\.from\("crm_saved_segments"\)\.insert/);
  assert.match(ui,/\.from\("crm_saved_segments"\)\.delete\(\)\.eq\("organization_id",organizationId\)/);
  assert.doesNotMatch(ui,/sendMessage|send_text|send_media/);
});

test("persisted contact photos reuse verified number checks without guessing LID or crossing companies",()=>{
  const sql=read("supabase/migrations-archive/20261207143841_crm_saved_avatars_verified_number_aliases.sql");
  assert.match(sql,/union_whatsapp_number_check_cache/);
  assert.match(sql,/provider_result->>'status'='verified'/);
  assert.match(sql,/customer_whatsapp_canonical_v1\(m->>'query'\)/);
  assert.match(sql,/v2\.chat_jid<>v\.chat_jid/);
  assert.match(sql,/union_whatsapp_order_contacts/);
  assert.match(sql,/a\.account_phone=i\.account_phone and a\.chat_jid=i\.chat_jid/);
  const cache=read("supabase/functions/union-whatsapp-inbox/avatar-cache.ts");
  assert.match(cache,/MAX_BYTES = 1024 \* 1024/);
  assert.match(cache,/redirect:"manual"/);
  assert.match(cache,/if\(!trusted\(url\)\)return null/);
  assert.match(cache,/cacheControl:"300"/);
  const pbx=read("src/features/telephony/application/pbx-saved-contact-cards.ts");
  assert.match(pbx,/window\.setInterval\(refresh,5\*60_000\)/);
  assert.match(pbx,/keys, revision, refreshTick/);
});

test("confirmed phone aliases share a saved avatar only for the same tenant, channel, account and JID",()=>{
 const sql=read("supabase/migrations-archive/20261207144645_crm_avatar_confirmed_ninth_digit_aliases.sql");
 assert.match(sql,/provider_result->>'status'='verified'/);
 assert.match(sql,/verified_unique as materialized/);
 assert.match(sql,/x.phone=v.phone and x.chat_jid<>v.chat_jid/);
 assert.match(sql,/y.organization_id=x.organization_id and y.channel_id=x.channel_id and y.account_phone=x.account_phone and y.chat_jid=x.chat_jid/);
 assert.match(sql,/x.phone=i.phone and y.phone=d.phone/);
 assert.match(sql,/from public.union_whatsapp_avatar_cache|join public.union_whatsapp_avatar_cache/);
 assert.match(sql,/revoke all on function public.crm_saved_avatar_paths_v1/);
});

test("central photo refresh is private, durable and limited to known connected WhatsApp identities",()=>{
 const sql=read("supabase/migrations-archive/20261207145135_crm_avatar_background_sync_queue.sql");
 const worker=read("supabase/functions/union-whatsapp-avatar-worker/index.ts");
 assert.match(sql,/private\.crm_avatar_sync_queue/);
 assert.match(sql,/ch\.phone=d\.account_phone/);
 assert.match(sql,/ch\.state='connected' and ch\.webhook_ready/);
 assert.match(sql,/p_token is distinct from ctl.token/);
 assert.match(sql,/limit 1 for update of q skip locked/);
 assert.match(sql,/interval '110 seconds'/);
 assert.match(sql,/interval '7 days'/);
 assert.match(sql,/grant execute on function public\.crm_avatar_sync_claim\(text\) to service_role/);
 assert.match(worker,/crm_avatar_sync_claim/);
 assert.match(worker,/bytesFromPhoto\(photo\)/);
 assert.match(worker,/job\.account_phone\+":"\+job\.chat_jid/);
 assert.match(worker,/crm_avatar_sync_finish/);
 assert.doesNotMatch(worker,/send_text|send_media/);
});

test("commercial portfolio includes unassigned customers and preserves company scope",()=>{
 const sql=read("supabase/migrations-archive/20261207150403_crm_portfolio_and_independent_deals.sql");
 const ui=read("src/features/customers/presentation/CrmPortfolioWorkspace.tsx");
 assert.match(sql,/with \(security_invoker=true\)/);
 assert.match(sql,/left join public\.crm_customer_relationships/);
 assert.match(sql,/e\.organization_id=new\.organization_id and e\.is_active/);
 assert.match(ui,/\.eq\("organization_id",organizationId\)/);
 assert.match(ui,/req\.is\("owner_employee_id",null\)/);
});
test("independent deals have tenant policies, audited changes and aggregate indicators",()=>{
 const sql=read("supabase/migrations-archive/20261207150403_crm_portfolio_and_independent_deals.sql");
 const ui=read("src/features/customers/presentation/CrmDealsWorkspace.tsx");
 const journey=read("src/features/customers/presentation/CustomerJourney.tsx");
 assert.match(sql,/alter table public\.crm_deals enable row level security/);
 assert.match(sql,/private\.crm_customer_relationship_allowed\(organization_id,entity_id,true\)/);
 assert.match(sql,/after insert or update of stage/);
 assert.match(sql,/grant select on public\.crm_deal_stage_events to authenticated/);
 assert.match(ui,/onDragStart=/);
 assert.match(ui,/onDrop=/);
 assert.match(ui,/\.eq\("updated_at",moving.deal.updated_at\)/);
 assert.match(ui,/crm_deal_summary/);
 assert.match(journey,/from\("crm_deal_stage_events"\)/);
 assert.match(list,/<CrmPortfolioWorkspace/);
 assert.match(list,/<CrmDealsWorkspace/);
});
test("customer commercial summary does not treat estimated deals as actual receipts",()=>{
 const ui=read("src/features/customers/presentation/CustomerCommercialSummary.tsx");
 assert.match(ui,/hasPermission\("finance.receivables.view"\)/);
 assert.match(ui,/crm_customer_receipts_summary/);
 assert.match(ui,/Recebimentos baixados \(bruto\)/);
 assert.match(ui,/Não representa todo o histórico de compras/);
});

test("tenant CRM has separate navigation and registration filters reset to all roles",()=>{
 const admin=read("src/app/Admin.tsx");
 const sidebar=read("src/features/admin-shell/presentation/AdminSidebar.tsx");
 const workspace=read("src/features/customers/presentation/CommercialCrmWorkspace.tsx");
 assert.match(list,/useState<"all" \| RegistrationRole>\("all"\)/);
 assert.match(list,/setRoleFilter\("all"\)/);
 assert.match(list,/title=\{platformUsersOnly \? "Usuários" : "Cadastro"\}/);
 assert.match(list,/platformUsersOnly \? "Novo usuário" : "Novo"/);
 assert.match(admin,/<Route path="crm\/\*" element=\{isPlatformOperatorOrganization\?crmHub:/);
 assert.match(sidebar,/onNavigateCrm\?\.\(s.id\)/);
 assert.match(workspace,/<TabRegistrations crmSection=\{current\}/);
 assert.match(workspace,/<CrmActivitiesWorkspace/);
});
test("recording history requires customer and PBX permissions and uses private playback",()=>{
 const sql=read("supabase/migrations-archive/20261207151134_crm_customer_recordings_exact_scope.sql");
 const ui=read("src/features/customers/presentation/CustomerRecordings.tsx");
 const os=read("src/features/orders/presentation/OrderDetailsContent.tsx");
 const details=read("src/features/registrations/presentation/RegistrationDetails.tsx");
 assert.match(sql,/auth.uid\(\) is null or not private\.pbx_recording_permission/);
 assert.match(sql,/cu.id=p_customer_id and cu.organization_id=p_organization_id/);
 assert.match(sql,/other.organization_id=cu.organization_id and other.id<>cu.id/);
 assert.match(sql,/r.status='ready' and r.expires_at>now\(\)/);
 assert.match(ui,/activeOrganizationId!==organizationId/);
 assert.match(ui,/hasPermission\("pbx.recordings.view"\)/);
 assert.match(ui,/\.playback\(row.id,supabaseUrl\)/);
 assert.match(os,/<CustomerRecordings organizationId=\{detail.organization_id\}/);
 assert.match(details,/<CustomerRecordings organizationId=\{selected.organization_id\}/);
});


test("customer photos reuse the existing media viewer without changing conversation selection",()=>{
 const trigger=read("src/shared/ui/admin/ContactPhotoPreview.tsx");
 const visuals=read("src/features/whatsapp-channels/presentation/WhatsAppInboxVisuals.tsx");
 const details=read("src/features/whatsapp-channels/presentation/UnionWhatsAppContactDetails.tsx");
 assert.ok(trigger.includes("module.UnionWhatsAppMediaViewer"));
 assert.ok(trigger.includes('type="image"'));
 assert.ok(trigger.includes("loaded === url"));
 assert.ok(trigger.includes("event.stopPropagation()"));
 assert.ok(trigger.includes("opened === url && createPortal"));
 assert.ok(visuals.includes("onPhotoClick && imageUrl && readyToken===imageToken"));
 assert.ok(details.includes('onPhotoClick={url=>setPreview({url,downloadUrl:null,type:"image"'));
 for(const file of ["UnionWhatsAppInboxPage","UnionWhatsAppFloatingPanel","WhatsAppDraftConversation","UnionWhatsAppContactsDialog"]){
  assert.doesNotMatch(read("src/features/whatsapp-channels/presentation/"+file+".tsx"),/onPhotoClick=/);
 }
 for(const file of ["CustomerRegistrationCard","../telephony/presentation/PbxContactDirectory","../telephony/presentation/UnionPbxOperatorWorkspace","../telephony/presentation/UnionPbxToolPage","../telephony/presentation/PbxMiniMissedCalls"]){
  const path=file.startsWith("../")?"src/features/"+file.slice(3)+".tsx":"src/features/customers/presentation/"+file+".tsx";
  assert.match(read(path),/<ContactPhotoPreview/);
 }
});

test("custom pipelines preserve commercial categories, tenant scope and audited custom-stage moves",()=>{
 const sql=read("supabase/migrations-archive/20261207152044_crm_configurable_pipelines_and_lead_qualification.sql");
 const ui=read("src/features/customers/presentation/CrmDealsWorkspace.tsx");
 const config=read("src/features/customers/presentation/CrmPipelineSettings.tsx");
 const journey=read("src/features/customers/presentation/CustomerJourney.tsx");
 assert.match(sql,/foreign key\(organization_id,pipeline_id,pipeline_stage_id\)/);
 assert.match(sql,/alter table public\.crm_pipeline_stages enable row level security/);
 assert.match(sql,/new\.stage=selected\.category/);
 assert.match(sql,/new\.pipeline_stage_id is distinct from old\.pipeline_stage_id/);
 assert.match(sql,/sum\(d\.estimated_value\*s\.probability\/100\)/);
 assert.match(ui,/req\.eq\("pipeline_id",pipeline.id\)/);
 assert.match(ui,/crm_pipeline_summary/);
 assert.match(ui,/<CrmPipelineSettings/);
 assert.match(config,/crm_create_pipeline/);
 assert.match(config,/\.eq\("organization_id",organizationId\)\.eq\("pipeline_id",pipeline.id\)/);
 assert.match(journey,/r\.stage_label\|\|/);
});
test("qualified leads create at most one linked deal for the same customer",()=>{
 const sql=read("supabase/migrations-archive/20261207152044_crm_configurable_pipelines_and_lead_qualification.sql");
 const ui=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
 assert.match(sql,/create unique index crm_deal_origin_lead_idx/);
 assert.match(sql,/l\.organization_id=new\.organization_id and l\.customer_entity_id=new\.entity_id/);
 assert.match(sql,/qualification in \('unrated','cold','warm','hot'\)/);
 assert.match(ui,/origin_lead_id:lead.id/);
 assert.match(ui,/\.eq\("qualification",qualification\)/);
 assert.match(ui,/next_contact_at:next\?\.toISOString\(\)/);
});
test("operational documents are linked without duplicating or changing their original records",()=>{
 const sql=read("supabase/migrations-archive/20261207152346_crm_deal_operational_links.sql");
 const ui=read("src/features/customers/presentation/CrmDealOperationalLinks.tsx");
 assert.match(sql,/num_nonnulls\(service_order_id,proposal_id,sale_id\)=1/);
 assert.match(sql,/alter table public\.crm_deal_operational_links enable row level security/);
 assert.match(sql,/o\.organization_id=p_org and o\.customer_id=e\.legacy_customer_id/);
 assert.match(sql,/security invoker/);
 assert.match(ui,/\.from\("crm_deal_operational_links"\)\.insert/);
 assert.match(ui,/\.from\("crm_deal_operational_links"\)\.delete/);
 assert.doesNotMatch(ui,/\.from\("(service_orders|sales_orders|sales_proposals)"\)\.(insert|update|delete)/);
});

test("monthly commercial goals count only won deals in the correct company and month",()=>{
 const sql=read("supabase/migrations-archive/20261207152624_crm_monthly_commercial_goals.sql");
 const ui=read("src/features/customers/presentation/CrmGoalsWorkspace.tsx");
 const workspace=read("src/features/customers/presentation/CommercialCrmWorkspace.tsx");
 assert.match(sql,/alter table public\.crm_commercial_goals enable row level security/);
 assert.match(sql,/n\.organization_id=g\.organization_id and n\.stage='won'/);
 assert.match(sql,/n\.closed_at>=/);
 assert.match(sql,/n\.closed_at</);
 assert.match(sql,/n\.owner_employee_id=g\.owner_employee_id/);
 assert.match(ui,/crm_goal_progress/);
 assert.match(ui,/não faturamento ou recebimentos/);
 assert.match(workspace,/<CrmGoalsWorkspace/);
});

test("commercial intelligence uses existing data and preserves financial and operational permissions",()=>{
 const sql=read("supabase/migrations-archive/20261207153027_crm_customer_consumption_and_action_priority.sql");
 const summary=read("src/features/customers/presentation/CustomerCommercialSummary.tsx");
 const leads=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
 const home=read("src/features/customers/presentation/CommercialCrmWorkspace.tsx");
 assert.match(sql,/security invoker/);
 assert.match(sql,/private\.crm_customer_relationship_allowed\(p_org,p_entity,false\)/);
 assert.match(sql,/case when p.finance_allowed then receipts.total end/);
 assert.match(sql,/with \(security_invoker=true\)/);
 assert.match(sql,/when l.stage in \('won','lost'\) then 0/);
 assert.match(summary,/crm_customer_consumption/);
 assert.match(leads,/from\("crm_lead_priority"\)/);
 assert.match(leads,/gte\("priority_score",50\)/);
 assert.match(leads,/Mais informações \(opcional\)/);
 assert.match(home,/<CrmManagementOverview/);
 assert.match(read("src/features/customers/presentation/CrmManagementOverview.tsx"),/O que precisa de atenção/);
});
test("new operational documents are linked only after the existing creation flow confirms the ID",()=>{
 const links=read("src/features/customers/presentation/CrmDealOperationalLinks.tsx");
 const dialogs=read("src/features/customers/presentation/CustomerActionDialogs.tsx");
 assert.match(links,/onCreated=\{id=>void linkCreated\(id,creating\)\}/);
 assert.match(links,/Registro criado, mas não vinculado/);
 assert.match(dialogs,/context.onCreated\?\.\(orderId\)/);
 assert.match(sales,/onEmbeddedSaleCreated\?\.\(sale.id\)/);
});

test("commercial proposals use the existing editor with the customer locked and link only the confirmed proposal",()=>{
  const editor=read("src/features/sales/presentation/SalesProposalEditorDialog.tsx");
  const links=read("src/features/customers/presentation/CrmDealOperationalLinks.tsx");
  assert.match(editor,/initialCustomer\|\|null/);
  assert.match(editor,/!initialCustomer&&<button/);
  assert.match(editor,/saved.id\),/);
  assert.match(links,/initialCustomer=\{\{id:entity.data.id,name:entity.data.name\}\}/);
  assert.match(links,/linkCreated\(id,"proposal"\)/);
  assert.match(links,/action==="proposal"\?\{proposal_id:id\}/);
  assert.match(links,/hasPermission\("sales.proposals.manage"\)/);
});

test("campaign drafts preserve audience criteria and review only eligible contacts with auditable permission",()=>{
 const sql=read("supabase/migrations-archive/20261214181656_crm_campaign_drafts_and_contact_permission.sql");
 const ui=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 const consent=read("src/features/customers/presentation/CustomerMarketingPermission.tsx");
 const profile=read("src/features/customers/presentation/CustomerRelationshipSection.tsx");
 const home=read("src/features/customers/presentation/CommercialCrmWorkspace.tsx");
 assert.match(sql,/alter table public\.crm_marketing_contact_events enable row level security/);
 assert.match(sql,/alter table public\.crm_campaign_drafts enable row level security/);
 assert.match(sql,/created_by=auth.uid\(\)/);
 assert.match(sql,/c.organization_id=crm_marketing_contact_events.organization_id/);
 assert.match(sql,/l\.decision='revoked'/);
 assert.match(sql,/l\.decision='granted' and l\.entity_id=a\.entity_id/);
 assert.match(sql,/group by 1 having count\(\*\)>1/);
 assert.match(sql,/d\.organization_id=p_org and d\.id=p_campaign and not d\.archived/);
 assert.match(sql,/security invoker/);
 assert.doesNotMatch(sql,/grant (?:update|delete)[^;]* on public\.crm_marketing_contact_events/);
 assert.match(ui,/segment_name:segment.name,lifecycle:segment.lifecycle/);
 assert.match(ui,/crm_campaign_preview/);
 assert.match(ui,/Nenhuma mensagem enviada/);
 assert.match(ui,/unit\*Number\(q.data.eligible\)/);
 assert.match(consent,/crm_register_marketing_contact/);
 assert.match(consent,/useState\("revoked"\)/);
 assert.match(profile,/<CustomerMarketingPermission/);
 assert.match(home,/<CrmCampaignsWorkspace/);
 assert.doesNotMatch(ui,/sendMessage|send_text|send_media/);
});

test("multichannel campaigns keep direct-contact checks conditional and store manual metrics per channel",()=>{
 const sql=read("supabase/migrations-archive/20261214182806_crm_campaign_multichannel_planning_results.sql");
 const ui=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 assert.match(sql,/alter table public\.crm_campaign_channel_results enable row level security/);
 assert.match(sql,/crm_campaign_channel_results.channel=any\(d.channels\)/);
 assert.match(sql,/d.organization_id=crm_campaign_channel_results.organization_id/);
 assert.match(sql,/primary key\(campaign_id,channel\)/);
 assert.match(ui,/const needsSegment=channels.includes\("whatsapp"\)/);
 assert.match(ui,/enabled:whatsapp,queryKey:\["crm-campaign-preview"/);
 assert.match(ui,/draft\.channels\.map\(v=><span key=\{v\}[^>]*><CrmChannelIcon channel=\{v\}\/>\{channelLabel\(v\)\}<\/span>\)/);
 assert.match(ui,/crm_campaign_channel_results/);
 assert.match(ui,/Dados informados manualmente/);
 assert.match(ui,/sem deduplicação de pessoas ou atribuição automática/);
 assert.doesNotMatch(ui,/sendMessage|send_text|send_media/);
});

test("campaign content calendar preserves channel and tenant scope and reports only explicitly attributed CRM outcomes",()=>{
 const sql=read("supabase/migrations-archive/20261214183151_crm_campaign_content_and_lead_attribution.sql");
 const calendar=read("src/features/customers/presentation/CrmCampaignContentCalendar.tsx");
 const campaigns=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 const leads=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
 assert.match(sql,/alter table public\.crm_campaign_content enable row level security/);
 assert.match(sql,/foreign key\(organization_id,campaign_id\)/);
 assert.match(sql,/new\.campaign_channel=any\(d.channels\)/);
 assert.match(sql,/d\.origin_lead_id=l\.id/);
 assert.match(sql,/where c\.organization_id=p_org and c\.id=p_campaign/);
 assert.match(calendar,/\.eq\("organization_id",organizationId\)/);
 assert.match(calendar,/Nenhuma publicação automática realizada/);
 assert.match(campaigns,/<CrmCampaignContentCalendar/);
 assert.match(campaigns,/url\.searchParams\.set\("utm_campaign",draft.id\)/);
 assert.match(campaigns,/crm_campaign_crm_summary/);
 assert.match(campaigns,/Não somar aos resultados manuais/);
 assert.match(leads,/campaign_id:draft.campaign==="none"\?null:draft.campaign/);
 assert.match(leads,/Campanha de origem/);
});

test("aftersales suggestions use eligible operational records, tenant permissions and actual feedback scores",()=>{
 const sql=read("supabase/migrations-archive/20261214184059_crm_followup_satisfaction.sql");
 const retention=read("supabase/migrations-archive/20261214184256_crm_followup_keep_open_cases.sql");
 const ui=read("src/features/customers/presentation/CrmFollowupWorkspace.tsx");
 const activities=read("src/features/customers/presentation/CrmActivitiesWorkspace.tsx");
 const journey=read("src/features/customers/presentation/CustomerJourney.tsx");
 assert.match(sql,/with \(security_invoker=true\)/);
 assert.match(sql,/o\.is_solved is true and o\.closure_outcome is null/);
 assert.match(sql,/o\.fulfillment_status='delivered'/);
 assert.match(sql,/public\.pdv_sales/);
 assert.match(sql,/primary key\(organization_id,source_kind,source_id\)/);
 assert.match(sql,/alter table public\.crm_followup_feedback enable row level security/);
 assert.match(sql,/s\.entity_id=p_entity and s\.source_kind=p_kind and s\.source_id=p_source/);
 assert.match(sql,/recommendation_score between 0 and 10/);
 assert.match(sql,/satisfaction_score between 1 and 5/);
 assert.match(retention,/q\.updated_at is not null and q\.status in \('pending','no_response','issue'\)/);
 assert.match(ui,/\.eq\("updated_at",editor.updated_at\)/);
 assert.match(ui,/crm_followup_summary/);
 assert.match(ui,/Não atribua notas sem uma resposta real/);
 assert.match(activities,/<CrmFollowupWorkspace/);
 assert.match(journey,/from\("crm_followup_feedback"\)/);
});

test("loyalty signals use verified posted receipts without changing manual relationship status",()=>{
 const sql=read("supabase/migrations-archive/20261214184713_crm_loyalty_and_campaign_receipts.sql");
 const identity=read("supabase/migrations-archive/20261214185331_crm_receivable_identity_query_pushdown.sql");
 const ui=read("src/features/customers/presentation/CustomerCommercialSummary.tsx");
 const portfolio=read("src/features/customers/presentation/CrmPortfolioWorkspace.tsx");
 assert.match(sql,/with \(security_invoker=true\)/);
 assert.match(sql,/count\(distinct e.id\) filter/);
 assert.match(sql,/r\.positive_customers>=10/);
 assert.match(sql,/r\.monetary_rank<=ceil\(r\.positive_customers\*0\.20\)/);
 assert.match(identity,/f\.origin_reference=o\.id::text/);
 assert.match(identity,/f\.counterpart_entity_id is null/);
 assert.match(identity,/billing_model',''\)<>'partner_warranty'/);
 assert.match(identity,/regexp_replace\(f\.counterpart_document_snapshot/);
 assert.match(ui,/enabled:finance&&loyaltyOpen/);
 assert.match(ui,/Valor histórico não é lucro nem LTV futuro/);
 assert.match(portfolio,/effectiveLoyalty==="all"\?"crm_customer_portfolio":"crm_customer_loyalty"/);
});
test("campaign financial attribution excludes ambiguous links and reversed settlements",()=>{
 const sql=read("supabase/migrations-archive/20261214184934_crm_verified_legacy_receivable_identity.sql");
 const ui=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 assert.match(sql,/having count\(distinct s\.deal_id\)=1/);
 assert.match(sql,/having count\(distinct deal_id\)=1/);
 assert.match(sql,/f\.resolved_entity_id=l\.entity_id/);
 assert.match(sql,/f\.origin_reference=o\.id::text/);
 assert.match(sql,/s\.settlement_status='posted' and s\.reversed_at is null/);
 assert.match(sql,/private\.can_access_finance\(p_org,'finance.receivables.view'\)/);
 assert.match(ui,/crm_campaign_financial_summary/);
 assert.match(ui,/Recebimentos líquidos de taxas/);
 assert.match(ui,/Não representa lucro, faturamento fiscal/);
});

test("customer purchase history uses scoped operational data and explainable opportunities",()=>{
 const sql=read("supabase/migrations-archive/20261214185745_crm_purchase_profile_and_commercial_productivity.sql");
 const ui=read("src/features/customers/presentation/CustomerCommercialSummary.tsx");
 assert.match(sql,/security invoker/);
 assert.match(sql,/private\.crm_customer_relationship_allowed\(p_org,p_entity,false\)/);
 assert.match(sql,/o\.organization_id=p_org and o\.cancelled_at is null/);
 assert.match(sql,/coalesce\(o\.return_sequence,0\)=0/);
 assert.match(sql,/count\(distinct r\.operation_id\)/);
 assert.match(sql,/public\.pdv_sale_items/);
 assert.match(ui,/enabled:enabled&&purchaseOpen/);
 assert.match(ui,/r\.kind==="product"&&r\.operations>=2/);
 assert.match(ui,/days>=180/);
 assert.match(ui,/não previsão de falha/);
});
test("commercial productivity and owner suggestions preserve scope and manual confirmation",()=>{
 const sql=read("supabase/migrations-archive/20261214185745_crm_purchase_profile_and_commercial_productivity.sql");
 const owner=read("supabase/migrations-archive/20261214185918_crm_suggest_existing_commercial_owner.sql");
 const goals=read("src/features/customers/presentation/CrmGoalsWorkspace.tsx");
 const leads=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
 assert.match(sql,/private\.crm_pipeline_permission\(p_org,false\)/);
 assert.match(sql,/p_end-p_start<=366/);
 assert.match(sql,/d\.stage='won' and d\.closed_at/);
 assert.match(goals,/enabled:enabled&&showProductivity&&validMonth/);
 assert.match(goals,/atribuídos ao responsável atual/);
 assert.match(owner,/private\.crm_pipeline_permission\(p_org,true\)/);
 assert.match(owner,/e\.is_active and not e\.is_test/);
 assert.match(owner,/order by coalesce\(l\.n,0\)\+coalesce\(d\.n,0\)/);
 assert.match(leads,/rpc\("crm_suggest_lead_owner"/);
 assert.match(leads,/setDraft\(d=>\(\{\.\.\.d,owner:suggestion.owner_id\}\)\)/);
 assert.match(leads,/Salve para confirmar/);
});

test("creative library keeps assets private and reuses files through tenant-scoped links",()=>{
 const sql=read("supabase/migrations-archive/20261214190308_crm_private_creative_library.sql");
 const ui=read("src/features/customers/presentation/CrmCreativeLibrary.tsx");
 const campaigns=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 assert.match(sql,/values\('crm-campaign-creatives','crm-campaign-creatives',false,26214400/);
 assert.match(sql,/alter table public\.crm_creatives enable row level security/);
 assert.match(sql,/alter table public\.crm_campaign_creative_links enable row level security/);
 assert.match(sql,/foreign key\(organization_id,creative_id\)/);
 assert.match(sql,/o\.owner_id=auth.uid\(\)::text/);
 assert.match(sql,/not exists\(select 1 from public\.crm_creatives c where c.storage_path=objects.name\)/);
 assert.match(ui,/upsert:false/);
 assert.match(ui,/createSignedUrl\(asset.storage_path,900\)/);
 assert.match(ui,/\.from\(BUCKET\)\.remove\(\[path\]\)/);
 assert.match(campaigns,/<CrmCreativeLibrary/);
 assert.match(campaigns,/Criativos vinculados/);
});
test("reviewed suggestions become deduplicated internal activities only after confirmation",()=>{
 const sql=read("supabase/migrations-archive/20261214190446_crm_reviewed_suggestion_to_activity.sql");
 const ui=read("src/features/customers/presentation/CustomerCommercialSummary.tsx");
 assert.match(sql,/private\.crm_customer_relationship_allowed\(p_org,p_entity,true\)/);
 assert.match(sql,/public\.crm_customer_purchase_profile\(p_org,p_entity\)/);
 assert.match(sql,/create unique index crm_activity_suggestion_once/);
 assert.match(sql,/on conflict\(organization_id,entity_id,suggestion_key\) where suggestion_key is not null do nothing/);
 assert.match(ui,/onClick=\{\(\)=>void createActivity\(o.kind,o.label,o.last\)\}/);
 assert.match(ui,/Criar atividade para amanhã/);
});

test("CRM navigation groups existing routes and independently toggles the sidebar",()=>{
 const sidebar=read("src/features/admin-shell/presentation/AdminSidebar.tsx");
 const nav=read("src/features/customers/presentation/CrmNavigation.tsx");
 const workspace=read("src/features/customers/presentation/CommercialCrmWorkspace.tsx");
 assert.match(sidebar,/setCrmExpanded\(v=>!v\)/);
 assert.match(sidebar,/crmExpanded&&!collapsed/);
 assert.match(nav,/sections:\["portfolio","segments"\]/);
 assert.match(nav,/sections:\["leads","deals","goals"\]/);
 assert.match(workspace,/CrmNavigationProvider/);
 for(const name of ["CrmPortfolioWorkspace","CrmSegmentsWorkspace","CrmLeadsWorkspace","CrmDealsWorkspace","CrmGoalsWorkspace"])assert.match(read("src/features/customers/presentation/"+name+".tsx"),/<CrmSectionTabs\/>/);
});
test("CRM campaign editor uses brand marks, standard dialog and optional details",()=>{
 const ui=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 const icons=read("src/features/customers/presentation/CrmChannelIcon.tsx");
 const help=read("src/features/customers/presentation/CrmUi.tsx");
 assert.match(ui,/CrmChannelIcon channel=\{ch.value\}/);
 assert.match(ui,/aria-pressed=\{checked\}/);
 assert.match(ui,/aria-expanded=\{advanced\}/);
 assert.match(ui,/titleAccessory={<CrmHelp/);
 assert.match(ui,/AdminRowActionsTrigger/);
 assert.match(ui,/enabled:enabled&&!draft&&needsSegment/);
 assert.match(icons,/Simple Icons/);
 assert.match(icons,/linkedin/);
 assert.match(help,/PopoverContent/);
});
test("commercial forms and tables use shared modal and progressive fade contracts",()=>{
 const shared=read("src/shared/ui/admin/AdminProgressiveTable.tsx");
 assert.match(shared,/fadeBottom && hasMore && !loadMoreError/);
 for(const name of ["CrmCampaignsWorkspace","CrmCampaignContentCalendar","CrmCreativeLibrary","CrmPortfolioWorkspace","CrmSegmentsWorkspace","CrmLeadsWorkspace","CrmDealsWorkspace","CrmActivitiesWorkspace","CrmFollowupWorkspace"])assert.match(read("src/features/customers/presentation/"+name+".tsx"),/fadeBottom countLabel=/);
 for(const name of ["CrmLeadsWorkspace","CrmDealsWorkspace","CrmGoalsWorkspace","CrmCampaignContentCalendar","CrmCreativeLibrary","CrmFollowupWorkspace"]) {
  const ui=read("src/features/customers/presentation/"+name+".tsx");
  assert.match(ui,/<AdminDialog open/);
  assert.match(ui,/footer=\{/);
 }
});

test("marketing subsections and campaign table reuse the actual CRM navigation, search and loading contracts",()=>{
 const marketing=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 const navigation=read("src/features/customers/presentation/CrmNavigation.tsx");
 const activities=read("src/features/customers/presentation/CrmActivitiesWorkspace.tsx");
 for(const ui of [marketing,navigation,activities]) assert.match(ui,/<AdminSubsectionTabs/);
 assert.doesNotMatch(marketing,/<AdminSegmentedControl/);
 assert.match(marketing,/<AdminSearchPanel/);
 assert.match(marketing,/<AdminLegendFilter/);
 assert.match(marketing,/pending=\{q.isPending\} pendingText="Consultando campanhas/);
 assert.match(marketing,/req\.contains\("channels",\[channelFilter\]\)/);
 assert.match(marketing,/req\.eq\("execution_status",statusFilter\)/);
 assert.match(marketing,/<CrmCampaignCreativeManager/);
 assert.match(marketing,/campaignScope=\{calendarCampaign\|\|undefined\}/);
});
test("calendar renders a month grid and supports leap years, year rollover and multiple entries per date",async()=>{
 const {calendarMonthDate,calendarMonthDays,groupCalendarItems}=await import("./crm-calendar.mjs");
 const leap=calendarMonthDays("2024-02");
 assert.equal(leap.length,35);
 assert.equal(leap[0],"2024-01-28");
 assert.ok(leap.includes("2024-02-29"));
 assert.equal(leap.at(-1),"2024-03-02");
 assert.equal(calendarMonthDate("2026-12",1).toISOString().slice(0,10),"2027-01-01");
 assert.equal(calendarMonthDate("2026-01",-1).toISOString().slice(0,10),"2025-12-01");
 const list=[{id:"a",planned_on:"2026-12-02"},{id:"b",planned_on:"2026-12-02"},{id:"c",planned_on:"2026-12-03"}];
 assert.deepEqual(groupCalendarItems(list).get("2026-12-02").map(x=>x.id),["a","b"]);
 const ui=read("src/features/customers/presentation/CrmCampaignContentCalendar.tsx");
 assert.match(ui,/grid grid-cols-7/);
 assert.match(ui,/calendarMonthDays\(month\)/);
 assert.match(ui,/setSelectedDay\(day\)/);
 assert.match(ui,/req\.eq\("campaign_id",campaignScope.id\)/);
 assert.match(ui,/start\(null,selectedDay\)/);
});
test("creative gallery and campaign manager reuse private thumbnails and tenant-scoped links",()=>{
 const library=read("src/features/customers/presentation/CrmCreativeLibrary.tsx");
 const cards=read("src/features/customers/presentation/CrmCreativeCards.tsx");
 const manager=read("src/features/customers/presentation/CrmCampaignCreativeManager.tsx");
 assert.match(library,/<CreativeThumbnail/);
 assert.match(library,/grid grid-cols-2 gap-3/);
 assert.doesNotMatch(library,/<table/);
 assert.match(cards,/createSignedUrls\(paths,900\)/);
 assert.match(cards,/IntersectionObserver/);
 assert.match(cards,/loading="lazy"/);
 assert.match(cards,/preload="metadata"/);
 assert.match(manager,/\.eq\("organization_id",organizationId\)/);
 assert.match(manager,/\.eq\("links.campaign_id",campaignId\)/);
 assert.match(manager,/\.insert\(\{organization_id:organizationId,campaign_id:campaignId,creative_id:a.id\}\)/);
 assert.match(manager,/<CreativeThumbnail/);
 assert.match(manager,/createSignedUrl\(a.storage_path,900\)/);
});

test("editorial materials preserve same-campaign identity and historical content links",()=>{
 const sql=read("supabase/migrations-archive/20261216182235_crm_editorial_content_creative_links.sql");
 const calendar=read("src/features/customers/presentation/CrmCampaignContentCalendar.tsx");
 const manager=read("src/features/customers/presentation/CrmCampaignCreativeManager.tsx");
 const campaigns=read("src/features/customers/presentation/CrmCampaignsWorkspace.tsx");
 assert.match(sql,/alter table public\.crm_content_creative_links enable row level security/);
 assert.match(sql,/foreign key\(organization_id,campaign_id,content_id\)/);
 assert.match(sql,/references public\.crm_campaign_creative_links\(organization_id,campaign_id,creative_id\) on delete restrict/);
 assert.match(sql,/c\.status in \('draft','ready'\)/);
 assert.match(calendar,/creative_links:crm_content_creative_links\(count\)/);
 assert.match(calendar,/contentId=\{creativeContent.id\}/);
 assert.match(manager,/\.eq\("links.content_id",contentId\)/);
 assert.match(manager,/\.eq\("campaign_links.campaign_id",campaignId\)/);
 assert.match(manager,/\.from\("crm_content_creative_links"\)\.insert/);
 assert.match(manager,/req\.ilike\("title"/);
 assert.match(campaigns,/content_links:crm_campaign_content\(count\)/);
 assert.match(campaigns,/creative_links:crm_campaign_creative_links\(count\)/);
 assert.match(campaigns,/aria-label=\{"Criativos de "\+d.name\}/);
});

test("management overview shows scoped bounded priorities and separates monthly estimated results from receipts",()=>{
 const ui=read("src/features/customers/presentation/CrmManagementOverview.tsx");
 assert.match(ui,/activeOrganizationId===organizationId/);
 assert.match(ui,/\.eq\("is_active",true\)/);
 assert.match(ui,/\.gte\("priority_score",50\)/);
 assert.match(ui,/\.lt\("due_at",now\)/);
 assert.match(ui,/\.lte\("expected_close",day\)/);
 assert.equal((ui.match(/\.limit\(5\)/g)||[]).length,3);
 assert.match(ui,/crm_commercial_productivity/);
 assert.match(ui,/crm_goal_progress/);
 assert.match(ui,/owner_employee_id===null/);
 assert.match(ui,/t\.won\/\(t\.won\+t\.lost\)/);
 assert.match(ui,/não receita ou recebimentos/);
 assert.match(ui,/refetchInterval:false/);
 assert.match(ui,/LoadingState/);
});

test("overview priority shortcuts open the corresponding scoped lists",()=>{
 const ui=read("src/features/customers/presentation/CrmManagementOverview.tsx");
 const leads=read("src/features/customers/presentation/CrmLeadsWorkspace.tsx");
 const deals=read("src/features/customers/presentation/CrmDealsWorkspace.tsx");
 const activities=read("src/features/customers/presentation/CrmActivitiesWorkspace.tsx");
 assert.match(ui,/onPriority\(g.section,g.focus\)/);
 assert.match(leads,/useState\(initialFocus==="priority"\)/);
 assert.match(activities,/useState\(initialFocus==="overdue"\?"overdue":"pending"\)/);
 assert.match(deals,/useState\(initialFocus==="closing"\)/);
 assert.match(deals,/if\(dueOnly\)req=req.in\("stage",\["qualified","proposal","negotiation"\]\).lte\("expected_close",today\);else/);
 assert.match(deals,/!dueOnly&&!lostOnly&&<AdminSelect ariaLabel="Alterar etapa"/);
});

test("post-sale navigation and filters preserve the operational access boundary",()=>{
 const workspace=read("src/features/customers/presentation/CommercialCrmWorkspace.tsx");
 const activities=read("src/features/customers/presentation/CrmActivitiesWorkspace.tsx");
 const followup=read("src/features/customers/presentation/CrmFollowupWorkspace.tsx");
 assert.match(workspace,/<CrmActivitiesWorkspace(?:(?!\/>)[\s\S])*?onOpenOrder=\{onOpenOrder\}/);
 assert.match(activities,/<CrmFollowupWorkspace[^>]*onOpenOrder=\{onOpenOrder\}/);
 assert.match(followup,/canOpenOrder=enabled&&hasPermission\("orders.details.view"\)&&!!onOpenOrder/);
 assert.match(followup,/r.source_kind==="os"&&canOpenOrder/);
 assert.match(followup,/onOpenOrder\?\.\(r.source_id\)/);
 assert.match(followup,/\.eq\("organization_id",organizationId\)/);
 assert.match(followup,/if\(source!=="all"\)req=req.eq\("source_kind",source\)/);
 assert.match(followup,/if\(search\)req=req.ilike\("customer_name"/);
 assert.match(followup,/\[\.\.\.key,since,filter,source,search,1\]/);
 assert.match(followup,/window.clearTimeout\(t\)/);
 assert.match(followup,/fadeBottom countLabel="acompanhamentos"/);
});

test("post-sale quick filters and upcoming contacts remain read-only and scoped",()=>{
 const ui=read("src/features/customers/presentation/CrmFollowupWorkspace.tsx");
 assert.match(ui,/import \{AdminSearchTextField\} from "@\/shared\/ui\/admin\/AdminSearchPanel"/);
 assert.match(ui,/filter==="upcoming"\)req=req.in\("status",\["pending","no_response"\]\).gt\("due_on",today\(\)\)/);
 assert.match(ui,/quickFilter=\(value:string\)=>\{setSource\("all"\);setName\(""\);setSearch\(""\);setFilter\(value\);\}/);
 assert.match(ui,/onClick=\{\(\)=>quickFilter\(x.filter!\)\}/);
 assert.match(ui,/refresh=\(\)=>\{void qc.invalidateQueries\(\{queryKey:key\}\);void qc.invalidateQueries\(\{queryKey:summaryKey\}\);\}/);
 assert.match(ui,/id:row.source_kind\+":"\+row.source_id/);
 assert.match(ui,/indicadores são gerais, independentemente dos filtros da tabela/);
});

test("commercial recovery lists lost deals across pipelines without changing stages",()=>{
 const ui=read("src/features/customers/presentation/CrmDealsWorkspace.tsx");
 assert.match(ui,/else if\(lostOnly\)req=req.eq\("stage","lost"\)/);
 assert.match(ui,/dueOnly\?today:"all",lostOnly,1/);
 assert.match(ui,/loss_reason.ilike/);
 assert.match(ui,/!dueOnly&&!lostOnly&&<AdminSelect ariaLabel="Alterar etapa"/);
 assert.match(ui,/setLostOnly\(v=>!v\);setDueOnly\(false\)/);
});
test("reactivation separates commercial lifecycle from registration status",()=>{
 const ui=read("src/features/customers/presentation/CrmPortfolioWorkspace.tsx");
 assert.match(ui,/if\(!finance\)return;setLoyalty\("reactivation"\);setRegistrationStatus\("active"\)/);
 assert.match(ui,/req.eq\("is_active",registrationStatus==="active"\)/);
 assert.match(ui,/effectiveLoyalty,registrationStatus,1/);
});
test("journey displays current quote status only through authorized order links",()=>{
 const ui=read("src/features/customers/presentation/CustomerJourney.tsx");
 assert.match(ui,/from\("service_order_quote_proposals"\).*\.eq\("organization_id",org\)\.in\("service_order_id",orderIds\).*\.limit\(LIMIT\)/);
 assert.match(ui,/Situação atual · versão/);
 assert.match(ui,/q.status==="rejected"\?q.rejection_reason:null/);
 assert.match(ui,/r.source_kind==="os"\?r.source_id:undefined/);
});

test("customer recordings normalize PBX phone identity without weakening tenant, ambiguity or playback checks",()=>{
 const sql=read("supabase/migrations/20261222181908_crm_customer_recordings_pbx_phone_identity.sql");
 assert.match(sql,/create or replace function private\.crm_customer_recordings/);
 assert.match(sql,/private\.pbx_phone_key_v3\(cu\.phone\)/);
 assert.match(sql,/private\.pbx_phone_key_v3\(cu\.whatsapp\)/);
 assert.match(sql,/other\.organization_id=cu\.organization_id and other\.id<>cu\.id and n\.phone in\(private\.pbx_phone_key_v3\(other\.phone\),private\.pbx_phone_key_v3\(other\.whatsapp\)\)/);
 assert.match(sql,/private\.pbx_phone_key_v3\(case when r\.scope='inbound' then c\.source else c\.destination end\)/);
 assert.match(sql,/auth.uid\(\) is null or not private\.pbx_recording_permission/);
 assert.match(sql,/private\.has_effective_organization_permission\(p_organization_id,'customers.view'\)/);
 assert.match(sql,/cu.id=p_customer_id and cu.organization_id=p_organization_id/);
 assert.match(sql,/r.organization_id=p_organization_id and r.scope in \('inbound','outbound'\) and r.status='ready' and r.expires_at>now\(\)/);
});
