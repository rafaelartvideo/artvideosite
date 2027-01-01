import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");
const MIGRATION_DIRS = ["supabase/migrations-archive", "supabase/migrations"].filter(dir => existsSync(dir));
const migrationFile = file => MIGRATION_DIRS.map(dir => `${dir}/${file}`).find(path => existsSync(path)) ?? `supabase/migrations/${file}`;
const panel = read("src/features/technician-panel/presentation/TechnicianPanel.tsx");
const rpc = read("supabase/migrations-archive/20261014180500_technician_order_address_problem_scope.sql");

// Compare the complete read bodies, including tenant joins, assignments, redaction and ordering.
// These historical bodies match the production definitions inspected on 2026-11-24.
function latestTechnicianRead(name) {
  // Migrations antigas ficam em migrations-archive; o baseline consolidado não conta como definição nova.
  const files = MIGRATION_DIRS.flatMap(dir => readdirSync(dir).map(file => `${dir}/${file}`))
    .filter(path => path.endsWith(".sql") && !path.endsWith("_production_baseline.sql") && path.split("/").pop() >= "20261124")
    .sort((a, b) => a.split("/").pop().localeCompare(b.split("/").pop())).reverse();
  for (const path of files) {
    const sql = read(path);
    if (sql.includes("v_permission_") && sql.toLowerCase().includes(`function public.${name}(`)) return functionBody(sql, name);
  }
  assert.fail(`No committed permission-cache migration found for ${name}`);
}

function functionBody(sql, name) {
  const start = sql.toLowerCase().indexOf(`function public.${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const definition = sql.slice(start);
  const body = definition.match(/\bas\s+(\$[a-z_]*\$)([\s\S]*?)\1\s*;/i);
  assert.ok(body, `missing body for ${name}`);
  return body[2];
}

function expandPermissionCache(body) {
  const assignments = [...body.matchAll(/(v_permission_[a-z_]+)\s*:=\s*(private\.[^;]+);/g)];
  assert.ok(assignments.length > 0, "expected invocation-local permission cache");
  const guardEnd = body.indexOf("end if;");
  for (const match of assignments) assert.ok(match.index > guardEnd, "cache must follow original access guard");
  let expanded = body.replace(/^\s*v_permission_[a-z_]+ boolean;\s*$/gm, "")
    .replace(/^\s*v_permission_[a-z_]+\s*:=\s*private\.[^;]+;\s*$/gm, "");
  for (const [, variable, expression] of assignments) {
    expanded = expanded.replace(new RegExp(`\\b${variable}\\b`, "g"), expression.replace("p_order_id,", "ord.id,"));
  }
  assert.doesNotMatch(expanded, /v_permission_/);
  return expanded.replace(/\s+/g, " ").trim();
}

for (const [name, baseline] of [
  ["get_my_technician_order_details_v1", "20261028124442_technician_customer_document_permission.sql"],
  ["list_my_technician_tasks_v1", "20261015084000_employee_self_schedule_and_technician_order_counts.sql"],
]) {
  test(`${name}: permission caching preserves every authorization and response expression`, () => {
    const optimized = latestTechnicianRead(name);
    const original = functionBody(read(migrationFile(baseline)), name);
    let expanded = expandPermissionCache(optimized);
    if (name === "get_my_technician_order_details_v1") {
      const attribution = "'media_id',media.id,'created_at',media.created_at,'uploaded_by',media.uploaded_by, 'uploaded_by_name',(select p.full_name from public.profiles p where p.id=media.uploaded_by), ";
      assert.ok(expanded.includes(attribution), "expected attribution from the actual media record");
      expanded = expanded.replace(attribution, "");
    }
    assert.equal(expanded, original.replace(/\s+/g, " ").trim());
    assert.doesNotMatch(optimized, /set_config|statement_timeout|disable row level security/i);
  });
}

test("painel técnico utiliza padrão de página, seção e toolbar do CRM", () => {
  assert.match(panel, /<PageHeader/);
  assert.match(panel, /<Section title="Cliente"/);
  assert.match(panel, /<Section title="Equipamento"/);
  assert.match(panel, /Serviços atribuídos/);
  assert.match(panel, /<AdminStickyToolbar/);
  assert.match(panel, /<BtnPrimary/);
  assert.match(panel, /<BtnSecondary/);
  assert.match(panel, /<FTextarea/);
});

test("painel abre uma OS existente sem acesso direto à OS comercial", () => {
  assert.match(panel, /useMatch\("\/admin\/technician-panel\/os\/:orderId"\)/);
  assert.match(panel, /service_order_id === routeOrderId/);
  assert.match(panel, /orderServices\.find\(/);
  assert.doesNotMatch(panel, /\.from\("service_orders"\)/);
  assert.doesNotMatch(panel, /unit_price|final_total|discount_amount/);
});

test("imagem do serviço oferece câmera e seleção separadas", () => {
  assert.match(panel, />Abrir câmera<\/BtnSecondary>/);
  assert.match(panel, />Selecionar imagem<\/BtnSecondary>/);
  assert.match(panel, /capture="environment"/);
  assert.match(panel, /multiple className="sr-only"/);
  assert.match(panel, /uploadTechnicianPhoto\(/);
  assert.match(panel, /onChange=\{event => void onUpload\(event\)\}/);
});

test("a RPC da OS técnica protege endereço/problema e filtra serviços por atribuição", () => {
  assert.match(rpc, /technician_panel\.data\.address/);
  assert.match(rpc, /technician_panel\.data\.problem/);
  assert.match(rpc, /private\.has_effective_organization_permission/);
  assert.match(rpc, /service_order_item_task_assignees/);
  assert.match(rpc, /employee\.profile_id=v_user/);
  assert.doesNotMatch(rpc, /'unit_price'|'final_total'|'discount_amount'/);
});


const secureMigration = read("supabase/migrations-archive/20261014190000_technician_order_secure_details_actions.sql");
const regularOrder = read("src/features/orders/presentation/OrderDetailsPage.tsx");
const sharedTabs = read("src/features/orders/presentation/OrderDetailSectionTabs.tsx");
const repository = read("src/features/technician-panel/infrastructure/technician-tasks.repository.ts");

test("OS técnica compartilha as abas da OS normal e separa Cliente e Equipamento", () => {
  assert.match(panel, /<OrderDetailSectionTabs/);
  assert.match(panel, /detailTab === "details"/);
  assert.match(panel, /<Section title="Cliente"/);
  assert.match(panel, /<Section title="Equipamento"/);
  assert.match(panel, /Serviços atribuídos/);
  assert.match(regularOrder, /<OrderDetailSectionTabs/);
  assert.match(sharedTabs, /Detalhes da OS/);
  assert.match(sharedTabs, /Produtos e Serviços/);
});

test("diagnóstico permanece autorizado e alteração de situação foi retirada do técnico", () => {
  assert.doesNotMatch(panel, /orderDetails\?\.can_change_situation/);
  assert.match(panel, /orderDetails\.can_edit_diagnosis/);
  assert.match(panel, /getMyTechnicianOrderDetails\(routeOrderId\)/);
  assert.doesNotMatch(panel, /changeMyTechnicianOrderSituation/);
  assert.match(panel, /updateMyTechnicianOrderDiagnosis\(routeOrderId, diagnosisDraft\)/);
  assert.match(repository, /get_my_technician_order_details_v1/);
  assert.doesNotMatch(repository, /change_my_technician_order_situation_v1/);
  assert.match(repository, /update_my_technician_order_diagnosis_v1/);
  assert.match(secureMigration, /private\.can_access_technician_order_v1/);
  assert.match(secureMigration, /service_order_item_task_assignees/);
  assert.match(secureMigration, /employee\.profile_id=\(select auth\.uid\(\)\)/);
  assert.match(secureMigration, /completed_at is not null or v_order\.cancelled_at is not null/);
  assert.match(secureMigration, /service_type_situations/);
});

test("dados comerciais não são expostos nas novas consultas do técnico", () => {
  const readFunction = secureMigration.split("create or replace function public.get_my_technician_order_details_v1")[1]
    .split("create or replace function private.guard_service_order_sensitive_update")[0];
  assert.doesNotMatch(readFunction, /'unit_price'|'final_total'|'service_price'|'subtotal'|'purchase_price'/);
  assert.match(readFunction, /technician_panel\.data\.internal_notes/);
  assert.match(readFunction, /technician_panel\.data\.order_items/);
  assert.match(readFunction, /technician_panel\.data\.situation/);
  assert.match(readFunction, /'available_situations'/);
  assert.match(readFunction, /jsonb_build_object/);
});

test("nenhuma permissão nova concede orders.edit ou visão geral de OS", () => {
  assert.doesNotMatch(secureMigration, /'orders\.edit'|'orders\.view_all'/);
  assert.match(secureMigration, /revoke all on function public\.get_my_technician_order_details_v1/);
  assert.match(secureMigration, /from public,anon,authenticated/);
  assert.match(secureMigration, /grant execute on function public\.get_my_technician_order_details_v1\(uuid\) to authenticated/);
});


const catalogMigration = read("supabase/migrations-archive/20261014194500_technician_order_catalog_and_history.sql");
const guardMigration = read("supabase/migrations-archive/20261014201500_technician_commercial_recalc_guard.sql");
const notesMigration = read("supabase/migrations-archive/20261014204000_technician_order_problem_internal_notes.sql");
const catalogUi = read("src/features/technician-panel/presentation/TechnicianOrderItemsSection.tsx");
const historyUi = read("src/features/technician-panel/presentation/TechnicianOrderHistoryDialog.tsx");
const taxonomy = read("src/features/employees/domain/permission-taxonomy.ts");

test("consulta o catálogo com permissões específicas sem expor preços", () => {
  assert.match(catalogMigration, /search_my_technician_order_catalog_v1/);
  assert.match(catalogMigration, /private\.can_access_technician_order_v1\(p_order_id,v_perm\)/);
  assert.match(catalogMigration, /technician_panel\.data\.order_items/);
  const query = catalogMigration.split("create or replace function public.search_my_technician_order_catalog_v1")[1]
    .split("create or replace function public.add_my_technician_order_item_v1")[0];
  assert.doesNotMatch(query, /'unit_price'|'sale_price'|'final_total'|'cost_price'/);
  assert.match(query, /'name',x\.name/);
  assert.match(catalogUi, /<Plus size=\{16\} className="shrink-0" aria-hidden="true" \/><span>Adicionar novo<\/span>/);
  assert.match(catalogUi, />Adicionar produto<\/BtnPrimary>/);
  assert.match(catalogUi, /searchMyTechnicianOrderCatalog/);
});

test("inclusões técnicas não alteram atribuições de serviços existentes", () => {
  assert.match(catalogMigration, /Este serviço já existe na OS/);
  assert.match(catalogMigration, /service_order_item_task_assignees/);
  assert.match(catalogMigration, /assigned_employee_id,status,updated_by/);
  assert.match(catalogMigration, /inventory\.quantity,0\)<p_quantity\*v_factor/);
  assert.match(catalogMigration, /or v_order\.is_solved or v_order\.cannot_be_solved/);
  assert.match(catalogUi, /addMyTechnicianOrderItem/);
  assert.match(catalogUi, /removeMyTechnicianOrderProduct/);
  assert.match(catalogMigration, /'technician_panel\.actions\.remove_product'/);
});

test("recálculo interno não permite editar preços, concluir nem acessar outra OS", () => {
  assert.match(guardMigration, /app\.technician_order_commercial_write/);
  assert.match(guardMigration, /app\.update_order_commercial_totals/);
  assert.match(guardMigration, /technician_panel\.actions\.add_product/);
  assert.match(guardMigration, /to_jsonb\(new\)/);
  assert.match(guardMigration, /orders\.complete/);
  assert.match(guardMigration, /set_config\('app\.technician_order_commercial_write','false',true\)/);
});

test("histórico técnico e textos da OS usam o mesmo padrão do CRM e RPCs restritas", () => {
  assert.match(panel, /<OrderHistoryPage/);
  assert.match(panel, /<TechnicianOrderItemsSection/);
  assert.doesNotMatch(panel, /updateMyTechnicianOrderNote/);
  assert.match(historyUi, /<AdminDialog/);
  assert.match(historyUi, /getMyTechnicianOrderHistory/);
  assert.match(catalogMigration, /get_my_technician_order_history_v1/);
  assert.match(catalogMigration, /technician_panel\.data\.history/);
  assert.match(notesMigration, /update_my_technician_order_note_v1/);
  assert.match(notesMigration, /p_field not in \('problem','internal_notes'\)/);
  assert.match(notesMigration, /technician_panel\.actions\.edit_problem/);
  assert.match(notesMigration, /technician_panel\.actions\.edit_internal_notes/);
  assert.match(notesMigration, /private\.can_access_technician_order_v1\(p_order_id,v_view_permission\)/);
  assert.match(notesMigration, /revoke all on function public\.update_my_technician_order_note_v1/);
});

test("novos checkboxes de técnico exigem visualização e vínculo ao painel", () => {
  const actions = ["add_service","add_product","remove_product","edit_problem","edit_internal_notes"];
  for (const action of actions) assert.match(taxonomy,
    new RegExp('technician_panel\\.actions\\.' + action + '": \\["technician_panel\\.data\\.'));
  assert.match(taxonomy, /technician_panel\.data\.history/);
  assert.match(repository, /search_my_technician_order_catalog_v1/);
  assert.match(repository, /add_my_technician_order_item_v1/);
  assert.match(repository, /remove_my_technician_order_product_v1/);
  assert.match(repository, /get_my_technician_order_history_v1/);
  assert.match(repository, /update_my_technician_order_note_v1/);
});


const strictMigration = read("supabase/migrations-archive/20261014211000_technician_strict_action_type_validation.sql");

test("RPCs técnicas rejeitam discriminadores nulos ou desconhecidos", () => {
  assert.match(strictMigration, /p_item_type is null or p_item_type not in/);
  assert.match(strictMigration, /p_field is null or p_field not in/);
  assert.match(strictMigration, /private\.can_access_technician_order_v1/);
});

test("modal da Agenda usa altura pelo conteúdo e limites compartilhados do CRM", () => {
  const agendaModal = panel.split('title="Agenda"')[1]?.split('</AdminDialog>')[0] ?? "";
  assert.ok(agendaModal.includes('className="!h-auto'), "O modal não deve ocupar a tela inteira");
  assert.ok(!agendaModal.includes("!h-[calc(100dvh"), "A altura fixa fazia o calendário invadir o cabeçalho");
  assert.ok(agendaModal.includes("<AgendaModalCalendar"), "Reutilizar a mesma Agenda da rota");
});

test("atalhos usam os botões originais do CRM com contador abaixo, sem cards extras", () => {
  // Valida a linha real dos atalhos; o skeleton inicial é apenas um placeholder.
  const realActionsStart = panel.indexOf('{(canViewAgenda || canViewWhatsApp) && <div className={`grid w-full');
  const realActionsEnd = panel.indexOf('<div className="space-y-3">', realActionsStart);
  const section = realActionsStart >= 0 && realActionsEnd > realActionsStart
    ? panel.slice(realActionsStart, realActionsEnd) : "";
  assert.ok(section.includes('grid w-full min-w-0 gap-2 sm:gap-4'), "A linha ocupa toda a largura do painel");
  assert.ok(section.includes('canViewAgenda && canViewWhatsApp ? "grid-cols-2" : "grid-cols-1"'), "Dois botões dividem igualmente a linha");
  assert.equal(section.split('<AdminButton variant="secondary" size="sm"').length - 1, 2);
  assert.ok(section.includes('!flex-col !gap-2'), "Contador abaixo do título");
  assert.ok(section.includes('bg-primary/10'), "Badge azul original");
  assert.ok(section.includes('Meus agendamentos'));
  assert.ok(section.includes('Meus atendimentos'));
  assert.ok(section.includes('myAgendaCount'));
  assert.ok(section.includes('myConversations.length'));
  assert.doesNotMatch(section, /<AdminCard/);
  assert.ok(panel.includes('filterAgendaData({'));
  assert.ok(panel.includes('technicianFilter: myEmployeeId'));
  assert.ok(panel.includes('event.date >= agendaCountWindow.monthStart'));
  assert.ok(section.includes('onClick={() => setAgendaModalOpen(true)}'));
  assert.ok(section.includes('setMyConversationsDialogOpen(true)'));
});

test("as telas do Painel do Técnico possuem JSX sintaticamente válido", async () => {
  for (const filename of [
    "TechnicianPanel.tsx",
    "TechnicianOrderItemsSection.tsx",
    "TechnicianOrderHistoryDialog.tsx",
    "TechnicianOrdersTable.tsx",
  ]) {
    const file = "src/features/technician-panel/presentation/" + filename;
    await assert.doesNotReject(
      transformWithEsbuild(read(file), file, { loader: "tsx", jsx: "automatic" }),
      "JSX inválido em " + filename,
    );
  }
});

test("lista inicial possui tabela responsiva, paginação e indicadores de andamento", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.match(panel, /<TechnicianOrdersTable/);
  assert.match(table, /<table/);
  assert.match(table, /<PaginationBar/);
  assert.match(table, /aria-label="Buscar minhas ordens de serviço"/);
  assert.match(table, /md:hidden/);
  assert.match(table, /pendente/);
  assert.match(table, /em andamento/);
});

test("resumo técnico usa status dos serviços e mantém layout mobile uniforme", async () => {
  const path = "src/features/technician-panel/domain/technician-order-progress.ts";
  const { code } = await transformWithEsbuild(read(path), path, { loader: "ts" });
  const { isTechnicianOrderCompleted } = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
  const services = statuses => statuses.map(status => ({ status }));
  assert.equal(isTechnicianOrderCompleted([]), false);
  assert.equal(isTechnicianOrderCompleted(services(["pending"])), false);
  assert.equal(isTechnicianOrderCompleted(services(["completed", "completed", "pending"])), false);
  assert.equal(isTechnicianOrderCompleted(services(["completed", "in_progress", "completed"])), false);
  assert.equal(isTechnicianOrderCompleted(services(["completed", "cancelled"])), false);
  assert.equal(isTechnicianOrderCompleted(services(["completed", "completed", "completed"])), true);
  // Um técnico terminou seus serviços, mas outro serviço da OS ainda está pendente.
  assert.equal(isTechnicianOrderCompleted(
    services(["completed", "completed"]).map(item => ({ ...item, order_services_completed: false }))
  ), false);
  assert.equal(isTechnicianOrderCompleted(
    services(["completed", "completed"]).map(item => ({ ...item, order_services_completed: true }))
  ), true);

  const migration = read("supabase/migrations-archive/20261015090000_technician_order_completion_from_all_services.sql");
  assert.match(migration, /'order_services_completed', not exists/);
  assert.match(migration, /other_item\.item_type in \('service','custom_service'\)/);
  assert.match(migration, /other_task\.status is distinct from 'completed'/);
  assert.match(migration, /employee\.profile_id=v_user/);
  assert.match(migration, /private\.has_effective_organization_permission/);

  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.match(panel, /assignedOrders\.filter\(isTechnicianOrderCompleted\)/);
  assert.match(panel, /openOrderCount = assignedOrders\.length - completedOrderCount/);
  assert.ok(panel.includes('h-[104px] w-full flex-col items-center justify-center'));
  assert.ok(panel.includes('onClick={() => setSummaryFilter(card.filter)}'));
  assert.ok(panel.includes('summaryItems.map'));
  assert.match(panel, /name: "Andamento"/);
  assert.match(table, /filter === "completed" && !isTechnicianOrderCompleted\(services\)/);
  assert.match(table, /grid w-full grid-cols-2 gap-2/);
  assert.match(table, /whitespace-nowrap/);
});

test("painel técnico usa Realtime e notificações em balão, sem atualizar manualmente", () => {
  assert.match(panel, /service_order_item_tasks/);
  assert.match(panel, /postgres_changes/);
  assert.match(panel, /notifyAdmin/);
  assert.doesNotMatch(panel, />Atualizar<\/BtnSecondary>/);
  assert.doesNotMatch(panel, /eyebrow="Atendimento"/);
  assert.doesNotMatch(panel, /<Section title="Localização da execução"/);
});

test("foto técnica tem limite também no banco, com validação de vínculo e sem preço", () => {
  const migration = read("supabase/migrations-archive/20261014215500_technician_equipment_fields_and_photo_limit.sql");
  assert.match(migration, /count\(\*\) from public\.service_order_item_task_photos/);
  assert.match(migration, /Limite de 3 imagens por serviço/);
  assert.match(migration, /private\.is_my_technician_task/);
  assert.match(migration, /technician_panel\.data\.equipment/);
  assert.match(panel, /photoCount >= 3/);
  assert.match(panel, /countMyTechnicianPhotos/);
  assert.doesNotMatch(migration, /'unit_price'|'final_total'|'subtotal'/);
});

const scopedMedia = read("supabase/migrations-archive/20261014224000_technician_order_customer_equipment_media.sql");

test("CPF/CNPJ do cliente possui permissão própria e permanece limitado à OS técnica", () => {
  const documentPermissionMigration = read("supabase/migrations-archive/20261028124442_technician_customer_document_permission.sql");
  assert.match(documentPermissionMigration, /technician_panel\.data\.customer_document/);
  assert.match(documentPermissionMigration, /private\.can_access_technician_order_v1\(ord\.id,'technician_panel\.data\.customer_document'\)/);
  assert.match(documentPermissionMigration, /get_my_technician_order_details_v1/);
  assert.match(panel, /hasPermission\("technician_panel\.data\.customer_document"\)/);
  assert.match(panel, /formatCpf\(orderDetails\.customer_document\)/);
  assert.match(panel, /formatCnpj\(orderDetails\.customer_document\)/);
  assert.match(taxonomy, /"technician_panel\.data\.customer_document": \["technician_panel\.data\.customer"/);
});

test("cliente e equipamento da OS técnica são carregados por RPC com permissões", () => {
  assert.match(scopedMedia, /'customer_document'/);
  assert.match(scopedMedia, /'customer_address'/);
  assert.match(scopedMedia, /'equipment_photos'/);
  assert.match(scopedMedia, /private\.can_access_technician_order_v1/);
  assert.match(scopedMedia, /technician_panel\.data\.equipment/);
  assert.doesNotMatch(scopedMedia, /'unit_price'|'final_total'|'subtotal'/);
  assert.match(panel, /getMyTechnicianEquipmentPhotoUrl/);
});

test("problema e notas são somente leitura, registros ficam no cabeçalho", () => {
  assert.doesNotMatch(panel, /openNoteEditor|saveOrderNote|noteField/);
  assert.match(panel, /<AdminPage open={!historyDialogOpen}/);
  assert.match(panel, /<AdminButton variant="secondary" size="sm"/);
  assert.ok(panel.includes('onClick={() => setHistoryDialogOpen(true)}><History size={14} /> Histórico</AdminButton>'));
  assert.doesNotMatch(panel, /ariaLabel="Alterar situação da OS"/);
});


test("o cabeçalho técnico centraliza a OS e o Histórico com divisória vertical", () => {
  assert.match(panel, /items-center justify-center gap-3 sm:gap-4/);
  assert.match(panel, /text-xl font-black tabular-nums text-foreground sm:text-2xl/);
  assert.match(panel, /border-l border-border pl-3 sm:pl-4/);
  assert.match(panel, /<AdminButton variant="secondary" size="sm"/);
  assert.match(panel, /technician_panel\.data\.history/);
});

test("o painel utiliza o cabeçalho compartilhado e cinco seções independentes", () => {
  assert.match(panel, /<AdminPage open=\{!historyDialogOpen\}/);
  assert.match(panel, /breadcrumb="Painel do Técnico"/);
  for (const title of ["Cliente", "Equipamento", "Descrição do problema", "Observações internas", "Diagnóstico"]) {
    assert.ok(panel.includes('<Section title="' + title + '"'), "Seção ausente: " + title);
  }
  assert.doesNotMatch(panel, /<StatusBadge/);
  assert.match(panel, /<OrderDetailSectionTabs/);
  assert.doesNotMatch(panel, /<nav aria-label="Navegação estrutural"/);
});

test("modal e miniaturas de imagens são os mesmos componentes da OS normal", () => {
  assert.match(panel, /<OrderImageLightbox/);
  assert.match(panel, /<OrderImageThumb/);
  assert.match(panel, /setViewEquipmentImage/);
  assert.doesNotMatch(panel, /target="_blank" rel="noreferrer"[\s\S]*?Foto da etiqueta/);
});

test("registros escritos são compartilhados com a OS normal por RPC segura", () => {
  const history = read("src/features/orders/presentation/OrderHistoryPage.tsx");
  const hook = read("src/features/technician-panel/application/useTechnicianOrderRecords.ts");
  const sql = read("supabase/migrations-archive/20261014231500_technician_shared_order_history_records.sql");
  assert.match(panel, /<OrderHistoryPage/);
  assert.match(history, /Novo registro/);
  assert.match(hook, /createMyTechnicianOrderRecord/);
  assert.match(sql, /service_order_history_notes/);
  assert.match(sql, /technician_panel\.actions\.history\.create/);
  assert.match(sql, /private\.can_access_technician_order_v1/);
  assert.doesNotMatch(sql, /'unit_price'|'final_total'|'subtotal'/);
});

test("Produtos e Serviços mantêm seções independentes e ações de execução na toolbar", () => {
  assert.match(panel, /<Section title="Execução do serviço">/);
  assert.match(panel, /<Section title=\{<span className="inline-flex items-center gap-2">\s*Imagens do serviço/);
  assert.match(panel, /<TechnicianOrderItemsSection\s/);
  assert.doesNotMatch(panel, /<TechnicianOrderItemsSection inline/);
  const toolbar = panel.slice(panel.lastIndexOf('<AdminStickyToolbar className="!flex-nowrap'));
  assert.match(toolbar, /onClick=\{\(\) => void runWithGps\("start"\)\}>Iniciar<\/BtnPrimary>/);
  assert.match(toolbar, /onClick=\{\(\) => void runWithGps\("finish"\)\}>Finalizar<\/BtnPrimary>/);
  assert.doesNotMatch(toolbar, /<Play |<Check |Iniciar serviço<\/span>|Finalizar serviço<\/span>/);
});


test("abas técnicas alinhadas: badge compacto na mesma linha sem deslocar o rótulo", () => {
  const tabs = read("src/features/orders/presentation/OrderDetailSectionTabs.tsx");
  assert.match(panel, /<OrderDetailSectionTabs value=\{detailTab\} onChange=\{setDetailTab\} compactMobile/);
  assert.ok(tabs.includes('grid min-w-0 grid-cols-2 gap-2 sm:flex sm:gap-5'));
  assert.ok(tabs.includes('min-h-12 justify-center gap-1 px-0.5 py-2'));
  assert.ok(tabs.includes('itemBadge.label.match(/^\\d+/)?.[0]'));
  assert.ok(tabs.includes('className="sm:hidden"'));
  assert.doesNotMatch(tabs, /flex-col-reverse/);
});

test("abrir mapa no Endereço usa apenas o ícone no mobile e mantém texto no desktop", () => {
  assert.match(panel, /<Section title="Endereço" actions=\{addressMapUrl/);
  assert.match(panel, /className="inline-flex h-9 w-9 shrink-0 items-center justify-center[^"]*sm:w-auto[^"]*"/);
  assert.match(panel, /<MapPin size=\{15\} aria-hidden="true" \/><span className="hidden sm:inline">Abrir mapa<\/span>/);
});

test("imagens técnicas: botões alinhados lado a lado e vazio tracejado", () => {
  assert.ok(panel.includes('className="mb-3 grid min-w-0 grid-cols-2 gap-2"'));
  assert.ok(panel.includes('<BtnSecondary className="!min-w-0 !w-full'));
  assert.ok(panel.includes('rounded-lg border border-dashed border-border bg-muted/20'));
  assert.ok(panel.includes('<AdminSectionEmpty compact>Nenhuma foto enviada.</AdminSectionEmpty>'));
});

test("ações do mobile são mais largas e ocultam o ícone original durante o loading", () => {
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  const catalogUi = read("src/features/technician-panel/presentation/TechnicianOrderItemsSection.tsx");
  const toolbar = panel.slice(panel.lastIndexOf('<AdminStickyToolbar className="!flex-nowrap'));

  assert.ok(layout.includes('mobileBackOnly && "max-sm:!h-10 max-sm:!w-[72px]'));
  assert.ok(toolbar.includes('max-sm:!min-w-[72px] max-sm:!shrink-0 max-sm:!px-3'));
  assert.ok(layout.includes('resolvedLoading && "[&_svg]:hidden"'));
  assert.ok(layout.includes('resolvedLoading ? <><ButtonLoadingSpinner />{loadingText ?? renderedChildren}</> : statusContent ?? renderedChildren'));
  assert.ok(panel.includes('<Pencil size={16} className="shrink-0" aria-hidden="true" /><span>Editar</span>'));
  assert.ok(catalogUi.includes('<Plus size={16} className="shrink-0" aria-hidden="true" /><span>Adicionar novo</span>'));
});

test("OS técnica não exibe tag nem permite alterar situação", () => {
  assert.doesNotMatch(panel, /aria-label="Carregando situação da OS"/);
  assert.doesNotMatch(panel, /situationUpdating|can_change_situation|onSituationChange|StatusBadge/);
  assert.doesNotMatch(panel, /ariaLabel="Alterar situação da OS"/);
  assert.doesNotMatch(panel, /aria-label="Carregando OS"/);
  const migration = read("supabase/migrations-archive/20261015001000_remove_technician_order_situation_change.sql");
  assert.match(migration, /revoke execute on function public\.change_my_technician_order_situation_v1/);
  assert.match(migration, /delete from public\.user_permission_overrides/);
  assert.match(migration, /delete from public\.permissions/);
});

test("o técnico adiciona serviços na seção atribuída e produtos na seção própria sem preços", () => {
  const hook = read("src/features/technician-panel/application/useTechnicianOrderRecords.ts");
  assert.match(panel, /<TechnicianOrderItemsSection mode="services"/);
  assert.match(panel, /<TechnicianOrderItemsSection mode="products"/);
  assert.match(catalogUi, /<Section title=\{<span className="inline-flex items-center gap-2">\s*Produtos/);
  assert.match(catalogUi, /Busque no estoque por nome ou SKU/);
  assert.match(catalogUi, /type === "product"/);
  assert.doesNotMatch(catalogUi, /unit_price|sale_price|final_total/);
  assert.match(hook, /row\.type === "note"/);
});

test("OS técnica aguarda dados e mídias antes da abertura e mostra endereço separado", () => {
  assert.match(panel, /aria-label="Carregando dados da OS"/);
  assert.match(panel, /Promise\.allSettled/);
  assert.doesNotMatch(panel, /photoLoadedServiceId !== selectedId/);
  assert.match(panel, /!orderDetails \|\| orderDetails\.id !== routeOrderId/);
  assert.match(panel, /<Section title="Endereço" actions=\{addressMapUrl/);
  assert.match(panel, /getAddressMapUrl\(/);
  assert.match(panel, /Abrir endereço da OS no mapa/);
  for (const field of ["CEP", "Rua", "Número", "Complemento", "Bairro", "Cidade", "Estado"]) {
    assert.ok(panel.includes('info("' + field + '"'), "Campo ausente: " + field);
  }
});

test("trocar de serviço não aciona loading global e reutiliza fotos enquanto o link é válido", () => {
  assert.match(panel, /const servicePhotos = selectedId \? photoCache\[selectedId\]/);
  assert.match(panel, /if \(!selectedId \|\| !\(canSeePhotos \|\| canSendPhotos\)\) return/);
  assert.match(panel, /const cached = photoCache\[selectedId\]/);
  assert.match(panel, /cached && cached\.expiresAt > Date\.now\(\)/);
  assert.match(panel, /window\.clearTimeout\(timeout\)/);
  assert.match(panel, /const photoLoading = Boolean\(/);
  assert.doesNotMatch(panel, /setPhotoLoadedServiceId/);
  assert.match(panel, /onClick=\{\(\) => openService\(service\)\}/);
  assert.match(panel, /actions=\{hasPermission\("technician_panel\.data\.order_items"\)/);
  assert.match(panel, /photoLoading \? "…" : photoCount/);
  assert.match(catalogUi, /\{products\.length\}/);
});

test("busca e filtros do painel técnico ficam separados da tabela paginada", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.ok(table.includes('Minhas ordens de serviço'));
  assert.match(table, /<table/);
  assert.match(table, /<PaginationBar/);
  assert.match(table, /space-y-4/);
  assert.match(table, /<AdminSearchPanel title="Minhas ordens de serviço"/);
  assert.match(table, /<AdminCard square/);
});

test("toolbar mantém ações em uma linha no mobile e Realtime evita consultas periódicas conectadas", () => {
  assert.match(panel, /!flex-nowrap/);
  assert.match(panel, /activeOrderIdRef/);
  assert.match(panel, /if \(!connected\) reconcile\(\)/);
  assert.match(panel, /postgres_changes/);
  assert.doesNotMatch(panel, /window\.setInterval\(reconcile, 60000\)/);
});

test("loader compartilhado exibe texto e spinner circular nos modais", () => {
  const feedback = read("src/shared/ui/admin/AdminFeedback.tsx");
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  const spinner = read("src/shared/ui/admin/AdminLoadingSpinner.tsx");
  assert.match(spinner, /export function LoadingSpinner/);
  assert.match(spinner, /border-r-transparent/);
  assert.match(feedback, /export \{ LoadingSpinner \} from "\.\/AdminLoadingSpinner"/);
  assert.match(feedback, /<LoadingSpinner size="md" \/>/);
  assert.doesNotMatch(feedback.slice(feedback.indexOf("export function LoadingState"),feedback.indexOf("export function EmptyState")),/LoadingDots/);
  assert.match(layout, /AdminStickyToolbarContext\.Provider/);
  assert.match(layout, /mobileBackOnly/);
});

test("lista técnica mantém tabela quadrada e filtros arredondados em duas colunas no mobile", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.match(table, /<AdminCard square/);
  assert.match(table, /<AdminSearchPanel/);
  assert.match(table, /grid w-full grid-cols-2 gap-2 sm:flex/);
  assert.match(table, /whitespace-nowrap rounded-lg border px-2 py-2/);
  assert.match(table, /sm:w-auto sm:px-3/);
  assert.match(table, /<PaginationBar/);
});

test("produtos têm formulário à esquerda, lista à direita e adicionar em largura total", () => {
  const catalogUi = read("src/features/technician-panel/presentation/TechnicianOrderItemsSection.tsx");
  assert.match(catalogUi, /lg:grid-cols-2/);
  assert.match(catalogUi, /Produtos adicionados/);
  assert.match(catalogUi, /<BtnPrimary className="w-full"/);
  assert.match(catalogUi, /Quantidade/);
  assert.match(catalogUi, /Busque no estoque por nome ou SKU/);
});

test("cabeçalhos da tabela técnica alinham com os valores na mesma coluna", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.ok(table.includes('<table className="min-w-[880px] text-left">'));
  assert.equal(table.split('<th scope="col" className="px-4 py-3 text-left">').length - 1, 5);
  assert.ok(table.includes('<td className="px-4 py-3 font-bold text-foreground">{services[0].os_number}</td>'));
});

test("painel principal não possui toolbar inferior mas a OS mantém a sua", () => {
  const start = panel.indexOf('{!routeOrderId ? <>');
  const end = panel.indexOf(' : orderLoadError', start);
  assert.ok(start >= 0 && end > start, "Não foi possível localizar a tela principal");
  const home = panel.slice(start, end);
  assert.match(home, /<TechnicianOrdersTable/);
  assert.doesNotMatch(home, /<AdminStickyToolbar/);
  assert.match(panel.slice(end), /<AdminStickyToolbar/);
});

test("buscador técnico reutiliza cabeçalho azul e UI compartilhada de inputs", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  const shared = read("src/shared/ui/admin/AdminSearchPanel.tsx");
  assert.match(shared, /admin-primary-bar/);
  assert.match(shared, /<Search size=\{14\}/);
  assert.match(table, /<AdminSearchPanel title="Minhas ordens de serviço"/);
  assert.match(table, /className=\{INPUT \+ " h-\[42px\] pl-9 text-sm"\}/);
  assert.match(table, /aria-label="Filtrar andamento"/);
  assert.match(table, /<AdminCard square/);
});

test("ordenação OS crescente e decrescente é aplicada antes da paginação", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  const shared = read("src/shared/ui/admin/AdminSearchPanel.tsx");
  const sortIndex = table.indexOf("if (sort) matching.sort");
  const paginationIndex = table.indexOf("const visible = rows.slice");
  assert.ok(sortIndex >= 0 && paginationIndex > sortIndex, "A ordenação deve preceder a paginação");
  assert.match(table, /osNumberCollator\.compare/);
  assert.match(table, /sort === "asc"/);
  assert.match(table, /<AdminSearchSortMenu value=\{sort\} onChange=\{setSort\}/);
  assert.match(table, /Ordenação padrão/);
  assert.match(table, /OS crescente/);
  assert.match(table, /OS decrescente/);
  assert.match(shared, /<DropdownMenuContent align="end"/);
  assert.match(shared, /onSelect=\{\(\) => onChange\(option.value\)\}/);
});

test("calendário filtra intervalo inclusivo de agendamentos com validação", () => {
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.match(table, /<Popover open=\{dateOpen\} onOpenChange=\{onDateOpenChange\}>/);
  assert.match(table, /<CalendarDays size=\{17\}/);
  assert.match(table, /scheduledDateKey\(services\[0\]\.scheduled_at\)/);
  assert.match(table, /scheduled < dateFrom/);
  assert.match(table, /scheduled > dateTo/);
  assert.match(table, /invalidPeriod/);
  assert.match(table, /onClick=\{applyDates\}>Filtrar/);
  assert.match(table, /setPage\(1\)/);
});

test("consulta técnica usa cache por organização e usuário, sem limpar a lista ao retornar", () => {
  assert.match(panel, /queryClient\.getQueryData<TechnicianTask\[\]>/);
  assert.match(panel, /queryClient\.fetchQuery/);
  assert.match(panel, /staleTime: 90_000/);
  assert.match(panel, /staleTime: 120_000/);
  assert.match(panel, /\["technician", "order-detail", activeOrganizationId, user\.id, routeOrderId\]/);
  assert.match(panel, /refresh\(true, false\)/);
  assert.match(panel, /queryClient\.invalidateQueries/);
});

test("falhas 500 do banco não provocam segunda leitura pesada automática no painel", () => {
  assert.match(panel, /staleTime: 90_000,\s*retry: false/);
  assert.match(panel, /staleTime: 120_000,\s*retry: false/);
});
