import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
test("Nova OS omite completamente o campo de situação quando a automação está ativa",()=>{
 const info=read("src/features/orders/presentation/OrderInformationSection.tsx");
 const payload=read("src/features/orders/application/order-form.ts");
 assert.match(info,/const autoInitial = !editingOS && !isDisposal && flowSettings.data\?\.automatic_order_situations === true/);
 assert.match(info,/\{!autoInitial && <div><FSelect label="Situação"/);
 assert.doesNotMatch(info,/Situação inicial|autoKey\.label/);
 assert.match(payload,/!\(!editingOrder && form.automatic_initial_situation === true\)/);
});
test("endereço exibe somente a obrigatoriedade e valida ao salvar; consulta CEP tem mensagem única",()=>{
 const loc=read("src/features/orders/presentation/OrderServiceLocationSection.tsx");
 const payload=read("src/features/orders/application/order-form.ts");
 assert.match(loc,/<CrmHelp label="Posse do equipamento">/);
 for(const text of ["Interna:","Externa:","Coleta do equipamento:","Cliente levará à assistência:","Atendimento em domicílio:"]) assert.ok(loc.includes(text),text);
 assert.doesNotMatch(loc,/!form\.service_\w+\.trim\(\) && <p/);
 assert.equal((loc.match(/\{serviceAddressMessage && <p/g)||[]).length,1);
 assert.match(payload,/Informe CEP, estado, cidade, rua e número/);
 assert.match(loc,/<FInput label="CEP" required/);
});

test("posse do equipamento vem logo após o cliente na criação, edição e detalhes",()=>{
 const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
 assert.match(editor,/<OrderCustomerSection[^\n]*\/>\s*\{!isDisposal&&serviceLocationSection\}\s*\{equipmentSection\}/);
 assert.equal((editor.match(/&&serviceLocationSection\}/g)||[]).length,1);
 const details=read("src/features/orders/presentation/OrderDetailsContent.tsx");
 assert.match(details,/<OrderCustomerDetailsSection detail=\{detail\}[\s\S]*?\/>\s*\{!isReturnOrder && !isDisposal && hasPermission\("orders\.section\.service_location"\) && \(/);
 assert.ok(details.indexOf('<Section title={detail.order_intake_mode') < details.indexOf('<Section title="Dados de endereço">'));
});


test("endereço e agendamento ficam no card de posse com ações na mesma linha",()=>{
 const loc=read("src/features/orders/presentation/OrderServiceLocationSection.tsx");
 const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
 const info=read("src/features/orders/presentation/OrderInformationSection.tsx");
 assert.match(editor,/<OrderServiceLocationSection[^>]*>[\s\S]*?<OrderOnsiteScheduleSection[^>]*\/>\s*<\/OrderServiceLocationSection>/);
 assert.match(loc,/\{children\}/);
 assert.match(loc,/getAddressMapUrl\(previewAddress\)/);
 assert.match(loc,/aria-label="Abrir endereço no mapa"/);
 assert.match(loc,/<MapPin size=\{17\}/);
 assert.match(loc,/md:grid-cols-\[minmax\(0,1fr\)_minmax\(0,2fr\)\]/);
 assert.doesNotMatch(info,/<Section title="Agendamento">/);
 assert.match(info,/<CalendarClock size=\{16\}\/>\{validSchedule \? "Reagendar"/);
 assert.match(info,/flex min-w-0 flex-1 flex-wrap items-center gap-x-3/);
});
