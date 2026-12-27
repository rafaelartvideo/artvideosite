import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8").replace(/\r\n/g,"\n");
test("Nova OS omite completamente o campo de situação quando a automação está ativa",()=>{
 const info=read("src/features/orders/presentation/OrderInformationSection.tsx");
 const payload=read("src/features/orders/application/order-form.ts");
 assert.match(info,/const autoInitial = !editingOS && !isDisposal && flowEnabled\(currentServiceType,flowSettings.data\?\.automatic_order_situations\)/);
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

test("abertura segue Cliente, Informações, Posse e Equipamento; detalhes mantêm posse ao lado do problema",()=>{
 const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
 assert.match(editor,/<OrderCustomerSection[^\n]*\/><\/div>\s*<div \{\.\.\.openingMetrics\.stepProps\("problem"\)\}><OrderInformationSection[^\n]*\s*\{!isDisposal&&<div \{\.\.\.openingMetrics\.stepProps\("logistics"\)\}>\{serviceLocationSection\}<\/div>\}\s*<div \{\.\.\.openingMetrics\.stepProps\("equipment"\)\}>[^\n]*equipmentSection/);
 assert.equal((editor.match(/\{serviceLocationSection\}/g)||[]).length,1);
 const details=read("src/features/orders/presentation/OrderDetailsContent.tsx");
 assert.match(details,/const showServiceLocation = !isReturnOrder && !isDisposal && hasPermission\("orders\.section\.service_location"\)/);
 assert.match(details,/const showProblem = !isDisposal && Boolean\(reportedProblem\) && hasPermission\("orders\.section\.problem"\)/);
 assert.match(details,/\(showProblem \|\| showServiceLocation\) && <div className=\{\x60grid min-w-0 gap-5 \$\{showProblem && showServiceLocation \? "lg:grid-cols-2" : "grid-cols-1"\}/);
 assert.match(details,/\{showProblem && \([\s\S]*?Descrição do problema[\s\S]*?<\/Section>\s*\)\}\s*\{showServiceLocation && \([\s\S]*?Posse do equipamento/);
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


test("acessórios ficam ao lado da OS externa e agendamento mantém controle compacto",()=>{
 const info=read("src/features/orders/presentation/OrderInformationSection.tsx");
 assert.match(info,/Possui acessórios\?<\/label>[\s\S]*?<AdminSegmentedControl[\s\S]*?className="w-fit grid-cols-2"/);
 assert.match(info,/Necessita agendamento\?<\/span>[\s\S]*?<AdminSegmentedControl[\s\S]*?className="w-fit grid-cols-2"/);
 assert.equal((info.match(/sm:grid-cols-\[max-content_minmax\(0,1fr\)\]/g)||[]).length,1);
 assert.match(info,/<div className=\{invoiceField \? "col-span-full grid min-w-0 items-start gap-4 sm:grid-cols-2" : "contents"\}>\s*<FSelect label="Prioridade"/);
 assert.match(info,/\{showExternalOrder&&<FInput label="OS Externa"[\s\S]*?\{showAccessories&&<div className="min-w-0 space-y-4">/);
 assert.match(info,/className="w-fit grid-cols-2"\s*\/>\s*<\/div>[\s\S]*?\{hasAccessories && \(/);
 assert.match(info,/\{hasAccessories && \([\s\S]*?<FInput[\s\S]*?label="Acessórios"/);
 assert.match(info,/\{needsScheduling && <div/);
});
