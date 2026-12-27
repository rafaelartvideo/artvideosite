import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=path=>readFileSync(path,"utf8");
test("Pré-OS pública é independente da sessão do CRM, sem pedir WhatsApp ou expor consulta de CPF",async()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 const app=read("src/app/App.tsx");
 for(const [name,source,loader] of [["PublicOrderIntakePage.tsx",page,"tsx"],["OrderIntakeWorkspace.tsx",read("src/features/orders/intake/OrderIntakeWorkspace.tsx"),"tsx"],["order-intake/index.ts",api,"ts"]])assert.ok((await transformWithEsbuild(source,name,{loader})).code);
 assert.ok(app.includes('pathname === "/solicitacao"'));
 assert.ok(page.includes("fetchAddressByZipCode(zip)"));
 assert.ok(page.includes("listIntakeModels(token,brand)"));
 assert.ok(page.includes("ctx.rotate(degrees*Math.PI/180)"));
 assert.ok(page.includes('c.toBlob(resolve,"image/webp",quality)'));
 assert.ok(!page.includes("lookupCpf("));
 assert.ok(!page.includes("lookup-cpf"));
 assert.ok(api.includes('.eq("token_hash",await hash(token))'));
 assert.ok(api.includes('crypto.subtle.sign("HMAC",key'));
 assert.ok(api.includes("crypto.randomUUID()"));
 assert.ok(api.includes("Date.parse(row.expires_at)<Date.now()"));
 assert.ok(api.includes('status:"submitting"'));
 assert.ok(api.includes("size>9_000_000"));
 assert.ok(api.includes('client.auth.getUser()'));
 assert.ok(api.includes('my_organization_permissions'));
 assert.ok(api.includes('client.from("union_whatsapp_conversations")'));
});
test("conversão usa CPF autenticado, editor existente e IDs de mídias sem novo upload",()=>{
 const staff=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 const tab=read("src/features/orders/presentation/TabOrders.tsx");
 const sql=read("supabase/migrations-archive/20261124143550_order_intake_requests.sql");
 const persist=read("src/features/orders/application/order-submission.ts");
 assert.ok(staff.includes("lookupCpf(item.payload.document,organizationId,null,{checkExisting:false})"));
 assert.ok(staff.includes("findQuickCustomerByTaxId"));
 assert.ok(staff.includes("birth_date:official?.birthDate"));
 assert.ok(staff.includes("gender:official?.gender"));
 assert.ok(tab.includes("creationRequestId:intake.id"));
 assert.ok(tab.includes("replaceOrderImages(intake.images"));
 assert.ok(persist.includes("&& !requireAtomic"));
 assert.ok(sql.includes("revoke all on public.order_intake_requests from public, anon, authenticated"));
 assert.ok(sql.includes("private.has_effective_organization_permission(new.organization_id,'orders.create')"));
 assert.ok(sql.includes("status='converted', order_id=new.id"));
 assert.ok(sql.includes("alter publication supabase_realtime add table public.order_intake_events"));
 assert.ok(sql.includes("and (created_by=auth.uid()"));
});


test("telefone opcional e fotos obrigatórias são validados no formulário e no servidor",()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 const staff=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 assert.ok(page.includes("Seu WhatsApp já está preenchido automaticamente."));
 assert.ok(page.includes('Telefone (opcional)'));
 assert.ok(page.includes('!hasPhoto("label")'));
 assert.ok(page.includes('!hasPhoto("problem")'));
 assert.ok(page.includes("validation(i)"));
 assert.ok(api.includes('!kinds.includes("label")||!kinds.includes("problem")'));
 assert.ok(api.includes("!validPhone(phone)"));
 assert.ok(staff.includes("localPhone(item.payload.phone):whatsapp"));
 assert.ok(staff.includes("phone,whatsapp"));
 // Execute the exact pure validator defined in the Edge Function.
 const start=api.indexOf("const ddCodes=");
 const end=api.indexOf("const phoneOf=",start);
 const validPhone=new Function(api.slice(start,end).replace("(v:string)","(v)")+"return validPhone;")();
 for(const number of ["7932220000","79912345678","11987654321"])assert.equal(validPhone(number),true);
 for(const number of ["","00912345678","7991234567","7912345678","11111111111"])assert.equal(validPhone(number),false);
});

test("cliente identificado preenche somente equipamento, defeito e revisão",()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 const staff=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 const sql=read("supabase/migrations-archive/20261124143926_order_intake_bound_customer.sql");
 assert.ok(page.includes("requires_customer_details===false?2:0"));
 assert.ok(page.includes("firstStep===0&&step===0"));
 assert.ok(page.includes("firstStep===0&&step===1"));
 assert.ok(page.includes("for(let i=firstStep;i<4;i++)"));
 assert.ok(page.includes("Math.max(firstStep,s-1)"));
 assert.ok(api.includes('requires_customer_details:!row.bound_customer_id'));
 assert.ok(api.includes('matches.length===1'));
 assert.ok(api.includes('matches[0].customer_id!==customer.id'));
 assert.ok(api.includes('bound_customer_id:boundCustomerId'));
 assert.ok(!api.includes('body.bound_customer_id'));
 assert.ok(staff.includes("item.bound_customer_id?{data:{id:item.bound_customer_id}"));
 assert.ok(sql.includes("c.id=r.bound_customer_id"));
});
test("Pré-OS da Artvideo reaproveita o validador, cache e ticket de CPF do site",()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 assert.ok(api.includes('"/functions/v1/artvideo-customer-access"'));
 assert.ok(api.includes('action:"registration_identity",cpf,name'));
 assert.ok(api.includes('artvideo_site_cpf_check_v1'));
 assert.ok(api.includes('artvideo_site_cpf_enforcement_v1'));
 assert.ok(api.includes('String(artvideo)!==org'));
 assert.ok(api.includes('if(row.bound_customer_id)return json({required:false})'));
 assert.ok(api.includes('if(!verified)await validateArtvideoIdentity'));
 assert.ok(!api.includes('APICPF_SITE_API_KEY'));
 assert.ok(!api.includes('https://apicpf.com/'));
 assert.ok(page.includes('identityProof.current'));
 assert.ok(page.includes('await checkIdentity()'));
 assert.ok(page.includes('cpf_identity_ticket:ticket||undefined'));
});

test("Pré-OS permanece em Atendimentos, com editor de OS, QR local, realtime e CPF após criação",async()=>{
 const staff=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 const tab=read("src/features/orders/presentation/TabOrders.tsx");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 const repo=read("src/features/orders/infrastructure/orders-customer.repository.ts");
 const realtime=read("src/features/orders/intake/OrderIntakeRealtime.tsx");
 for(const [path,source] of [["staff.tsx",staff],["tab.tsx",tab],["inbox.tsx",inbox],["realtime.tsx",realtime]])assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code);
 assert.ok(!tab.includes("OrderIntakeWorkspace"));
 assert.ok(inbox.includes('setIntakeContext({org:activeOrganizationId})'));
 assert.ok(staff.includes('QRCodeSVG value={link}'));
 assert.ok(!staff.includes('<Section title="Cliente"'));
 assert.ok(!staff.includes('<Section title="Equipamento"'));
 assert.ok(staff.includes('preparingText="Preparando Nova OS..."'));
 assert.ok(staff.includes("PaginationBar page={page+1}"));
 assert.ok(staff.includes('useDetachedOrderEditor("Pré-OS Digital")'));
 assert.ok(staff.includes("customerDraft:{values,address:item.payload.address}"));
 assert.ok(!staff.includes("setConfirmed"));
 assert.ok(!staff.includes("completeExisting"));
 assert.ok(!staff.includes("list.refetch()"));
 assert.ok(staff.includes("verifiedDemographics=official&&current"));
 assert.ok(!tab.includes("Endereço informado na Pré-OS:"));
 assert.ok(tab.indexOf("if (!savedOrderId) return;")<tab.indexOf("await completeIntakeCustomerDemographics("));
 assert.ok(repo.includes('.is("birth_date",null)'));
 assert.ok(realtime.includes('status==="SUBSCRIBED"'));
 assert.ok(realtime.includes('queryKey:["order-intake",org]'));
});

test("geração e recuperação de QR usam o mesmo modal e cancelamento atualiza a lista",()=>{
 const page=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 assert.ok(page.includes('setLinkMode("generating")'));
 assert.ok(page.includes('QRCodeSVG value={link}'));
 assert.ok(page.includes('loadingText="Cancelando..."'));
 assert.ok(page.includes('client.setQueryData<Awaited<ReturnType<typeof listIntakes>>>'));
 assert.ok(page.includes('onClick={backToList}'));
 assert.ok(!page.includes('Solicitação individual'));
 assert.ok(!page.includes('Novo link'));
 assert.ok(api.includes("recoverableToken(org,row.id)"));
 assert.ok(api.includes("digest!==row.token_hash"));
 assert.ok(api.includes("body.replace_legacy!==true"));
 assert.ok(api.includes('.eq("token_hash",row.token_hash)'));
 assert.ok(api.includes('keys.has("whatsapp.inbox.send")'));
 assert.ok(api.includes('registered.get(bound_customer_id)||names.get(row.conversation_id)'));
});

test("token recuperável não muda entre chamadas e é isolado por empresa e solicitação",async()=>{
 const {webcrypto}=await import("node:crypto");
 const api=read("supabase/functions/order-intake/index.ts");
 const start=api.indexOf("async function recoverableToken("),end=api.indexOf("\n}",start)+2;
 const source=api.slice(start,end).replace("(org:string,id:string)","(org,id)").replace('get("SUPABASE_SERVICE_ROLE_KEY")!','get("SUPABASE_SERVICE_ROLE_KEY")');
 const fn=new Function("Deno","crypto",source+";return recoverableToken;")({env:{get:()=>"test-key-only"}},webcrypto);
 const a=await fn("org-a","id-a");
 assert.match(a,/^[a-f0-9]{64}$/);
 assert.equal(a,await fn("org-a","id-a"));
 assert.notEqual(a,await fn("org-b","id-a"));
 assert.notEqual(a,await fn("org-a","id-b"));
 assert.ok(api.includes("await hash(match[1])===row.token_hash"));
 assert.ok(api.includes('client.from("union_whatsapp_messages")'));
});

test("wizard público tem erros locais, fotos por categoria, revisão e uma preparação para Nova OS",()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
 assert.ok(page.includes("aria-invalid={Boolean(fieldErrors[key])}"));
 assert.ok(page.includes('error={fieldErrors.type_id}'));
 assert.ok(page.includes('inlineError("problem")'));
 assert.ok(page.includes('errors.problemPhoto'));
 assert.ok(page.includes('capture="environment"'));
 assert.ok(page.includes("cameraInput.current?.click()"));
 assert.ok(page.includes("fileInput.current?.click()"));
 assert.ok(page.includes("pending.replaceUrl?p.map"));
 assert.ok(page.includes('role="dialog" aria-modal="true"'));
 assert.ok(!page.includes('photoButton("equipment"'));
 assert.ok(page.includes('reviewField("Marca"'));
 assert.ok(page.includes('reviewField("Descrição do problema"'));
 assert.ok(page.lastIndexOf('photoButton("problem"')<page.indexOf("Confirmo os dados"));
 assert.ok(page.includes("company_logo_url"));
 assert.ok(api.includes("company_logo_url:companyLogo"));
 assert.ok(api.includes('.eq("organization_id",org.id).eq("id",logoId)'));
 assert.ok(inbox.includes("fallback={newOrder.intake?null:"));
 assert.ok(inbox.includes("if(intakeContext)void loadEmbeddedNewOrder()"));
});

test("confirmação pública usa apenas o WhatsApp empresarial da conversa vinculada",()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 assert.ok(page.includes("Solicitação confirmada!"));
 assert.ok(page.includes("Confirmar pelo WhatsApp"));
 assert.ok(page.includes('https://wa.me/${confirmationPhone}?text=${encodeURIComponent('));
 assert.ok(page.includes("setConfirmationPhone(r.confirmation_phone||null)"));
 assert.ok(page.includes("setConfirmationPhone(c.confirmation_phone||null)"));
 assert.ok(api.includes('.select("account_phone").eq("organization_id",row.organization_id).eq("id",row.conversation_id)'));
 assert.ok(api.includes('return json({status:"received",confirmation_phone})'));
 assert.equal((api.match(/return receivedResponse\(\);/g)||[]).length,3);
});

test("Pré-OS completa carrega campos técnicos e tipos de atendimento e abre o editor sem alterar cadastros",async()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 const staff=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 const tab=read("src/features/orders/presentation/TabOrders.tsx");
 const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
 const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
 const modals=read("src/features/orders/presentation/OrderWorkflowModals.tsx");
 const combo=read("src/features/orders/intake/IntakeCatalogField.tsx");
 const quick=read("src/features/orders/presentation/OrderQuickCreateModals.tsx");
 for(const [name,source] of [["combo",combo],["editor",editor],["equipment",equipment],["modals",modals],["quick",quick],["tab",tab]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code,name);
 assert.ok(page.includes("catalog.service_types"));
 assert.ok(page.includes("catalog?.technical_fields"));
 assert.ok(page.includes("modelsByBrand"));
 assert.ok(page.includes("errors.serial"));
 assert.ok(page.includes("errors.service_type_id"));
 assert.ok(page.includes("errors.model"));
 assert.ok(page.includes("errors[f.id]"));
 assert.ok(page.includes("readSerialCodes(file)"));
 assert.ok(equipment.includes("readSerialCodes(file)"));
 assert.ok(combo.includes("Outro / não encontrado"));
 assert.ok(api.includes('from("equipment_type_technical_fields")'));
 assert.ok(api.includes('from("service_types")'));
 assert.ok(api.includes("intakeTechnicalFields(admin,org.id,typeId)"));
 assert.ok(api.includes('model_id:modelId'));
 assert.ok(api.includes('technical_values:technicalValues'));
 assert.ok(api.includes('!["label","problem"].includes(String(k))'));
 assert.ok(staff.includes("onConvert(current?.id||null"));
 assert.ok(staff.includes(">Abrir OS <ArrowRight"));
 assert.ok(!staff.includes("QuickCustomerModal"));
 assert.ok(!staff.includes("continueReview"));
 assert.ok(!staff.includes("updateOrderCustomer"));
 assert.ok(tab.includes("technicalValues:typeValid?"));
 assert.ok(tab.includes("p.service_type_id"));
 assert.ok(editor.includes("intakeMode={Boolean(initialIntake)}"));
 assert.ok(equipment.includes('Registros do sintoma'));
 assert.ok(modals.includes("initialIntake?.customerDraft?.values"));
 assert.ok(modals.includes("initialModelName="));
});


test("Pré-OS separa PF/PJ e transfere os dados empresariais para Nova OS",()=>{
 const page=read("src/features/orders/intake/PublicOrderIntakePage.tsx");
 const api=read("supabase/functions/order-intake/index.ts");
 const staff=read("src/features/orders/intake/OrderIntakeWorkspace.tsx");
 assert.ok(page.includes('Pessoa física'));
 assert.ok(page.includes('Pessoa jurídica'));
 assert.ok(page.includes('fetchCnpjData(document)'));
 assert.ok(page.includes('trade_name:trade||legal'));
 assert.ok(page.includes('cnpjBusy||Boolean(pending)'));
 assert.ok(api.includes('customer_type:customerType'));
 assert.ok(api.includes('customerType==="PF"?!validCpf(cpf):!validCnpj(cpf)'));
 assert.ok(staff.includes('trade_name:item.payload.trade_name||name'));
 assert.ok(staff.includes('legal_name:name'));
});


test("CPF e nome são obrigatórios na Artvideo e no ambiente Teste, sem liberar outras empresas",async()=>{
 const api=read("supabase/functions/order-intake/index.ts");
 const start=api.indexOf("const CPF_IDENTITY_TEST_ORG="),end=api.indexOf("async function validateArtvideoIdentity",start);
 const policy=new Function("check","IdentityError",api.slice(start,end).replace("(admin:any,org:string)","(admin,org)")+";return artvideoIdentityRequired;")(r=>r.data,Error);
 const db=enabled=>({rpc:async name=>({data:name==="artvideo_organization_id"?"artvideo-id":enabled})});
 assert.equal(await policy(db(true),"artvideo-id"),true);
 assert.equal(await policy(db(true),"5bcd7ec7-38f0-4dda-a84c-10429bd46b23"),true);
 assert.equal(await policy(db(true),"other-tenant"),false);
 await assert.rejects(()=>policy(db(false),"artvideo-id"));
 await assert.rejects(()=>policy(db(false),"5bcd7ec7-38f0-4dda-a84c-10429bd46b23"));
});
