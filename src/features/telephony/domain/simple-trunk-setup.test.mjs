import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformWithEsbuild} from 'vite';
import {spawnSync} from 'node:child_process';
const sourcePath='src/features/telephony/domain/simple-trunk-setup.ts';
const org='11111111-1111-4111-8111-111111111111';const extension='22222222-2222-4222-8222-222222222222';
const empty=()=>({schema_version:1,routing_enabled:false,...Object.fromEntries(['providers','contracts','connections','trunks','capacity_pools','dids','groups','outbound_routes'].map(key=>[key,[]]))});
async function model(){const code=await transformWithEsbuild(readFileSync(sourcePath,'utf8').replace(/^import type .*;$/gm,''),sourcePath,{loader:'ts'});return import('data:text/javascript;base64,'+Buffer.from(code.code).toString('base64'));}
function idFactory(){let i=10;return()=>`33333333-3333-4333-8333-${String(i++).padStart(12,'0')}`;}
const input=()=>({name:'Linha comercial',host:'sip.example.com',username:'101',extensionIds:[extension],contractLimit:3});
test('one simple form builds the existing graph without secret or automatic activation',async()=>{const m=await model();const original=empty();const {document,connectionId}=m.prepareSimpleTrunk(original,org,input(),[extension],idFactory());assert.equal(original.connections.length,0);assert.equal(document.routing_enabled,false);for(const key of ['providers','contracts','connections','trunks','groups','outbound_routes'])assert.equal(document[key].length,1,key);assert.equal(document.connections[0].id,connectionId);assert.equal(document.connections[0].auth_mode,'registration');assert.equal(document.connections[0].port,5060);assert.equal(document.connections[0].inbound_enabled,false);assert.deepEqual(document.groups[0].extension_ids,[extension]);assert.equal(document.capacity_pools.length,6);assert.ok(document.capacity_pools.every(pool=>pool.shared_limit===3&&pool.confidence==='contract'));assert.doesNotMatch(JSON.stringify(document),/password|secret/);
const result=spawnSync(process.platform==='win32'?'python':'python3',['-c',"import sys,json;sys.path.insert(0,'scripts/union-pbx-agent');from universal_telephony import validate_document;v=json.load(sys.stdin);validate_document(v['document'],v['org'])"],{input:JSON.stringify({org,document}),encoding:'utf8'});assert.equal(result.status,0,result.stderr);});
test('unknown entitlement remains unknown at all levels',async()=>{const m=await model();const {document}=m.prepareSimpleTrunk(empty(),org,{...input(),contractLimit:null},[extension],idFactory());assert.ok(document.capacity_pools.every(pool=>pool.shared_limit===null&&pool.confidence==='unknown'));assert.equal(document.routing_enabled,false);});
test('second account reuses compatible contract and authorizations without raising any upper limit',async()=>{const m=await model();const ids=idFactory();const first=m.prepareSimpleTrunk(empty(),org,{...input(),contractLimit:1},[extension],ids).document;const before=structuredClone(first);const second=m.prepareSimpleTrunk(first,org,{...input(),username:'102',contractLimit:10},[extension],ids).document;assert.deepEqual(first,before);assert.equal(second.providers.length,1);assert.equal(second.contracts.length,1);assert.equal(second.groups.length,1);assert.equal(second.outbound_routes.length,1);assert.equal(second.groups[0].members.length,2);assert.deepEqual(second.groups[0].extension_ids,[extension]);for(const pool of first.capacity_pools)assert.deepEqual(second.capacity_pools.find(row=>row.id===pool.id),pool);});
test('unsafe and ambiguous quick setups are refused rather than overriding configuration',async()=>{const m=await model();for(const change of [{host:'sip.example.com;evil=yes'},{extensionIds:['foreign']},{extensionIds:[]},{contractLimit:0},{contractLimit:1.5},{contractLimit:10001}])assert.throws(()=>m.prepareSimpleTrunk(empty(),org,{...input(),...change},[extension],idFactory()));assert.throws(()=>m.prepareSimpleTrunk({...empty(),routing_enabled:true},org,input(),[extension],idFactory()),/Desative/);const ids=idFactory();const doc=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids).document;assert.throws(()=>m.prepareSimpleTrunk(doc,org,{...input(),username:'101'},[extension],ids),/já/);assert.throws(()=>m.prepareSimpleTrunk(doc,org,{...input(),username:'102',referenceConnectionId:'foreign'},[extension],ids));});
const fvxOperator=()=>({id:'f',name:'FVX',host:'sip2.fvx.com.br',port:5060,transport:'udp',auth_mode:'registration',realm:'*',signaling_cidrs:['208.89.105.205/32'],options:{did_source:'registered_account'},shared_signaling:true,status:'homologated',revision:1});
async function operatorModel(){const path='src/features/telephony/domain/operator-setup.ts';const code=await transformWithEsbuild(readFileSync(path,'utf8').replace(/^import type .*;$/gm,''),path,{loader:'ts'});return import('data:text/javascript;base64,'+Buffer.from(code.code).toString('base64'));}
test('simple setup is the default and the technical wizard is opt-in',async()=>{const ui=readFileSync('src/features/telephony/presentation/UnionPbxUniversalTelephony.tsx','utf8');assert.match(ui,/\[advanced,setAdvanced\]=useState\(false\)/);assert.match(ui,/UnionPbxSimpleTrunkSetup/);assert.match(ui,/<AdminSubsectionTabs/);assert.doesNotMatch(ui,/label:['"]Configuração avançada['"]/);assert.match(ui,/advanced\?\[\{id:'technical'/);assert.match(ui,/advanced&&/);const form=readFileSync('src/features/telephony/presentation/UnionPbxSimpleTrunkSetup.tsx','utf8');assert.match(form,/Servidor SIP/);assert.match(form,/Usuário SIP/);assert.match(form,/Senha SIP/);assert.match(form,/setPassword\(''\)/);assert.match(form,/confirmed/);assert.doesNotMatch(form,/localStorage|sessionStorage|console\./);assert.ok((await transformWithEsbuild(form,'simple.tsx',{loader:'tsx',jsx:'automatic'})).code);});


test('custom and conflicting destination rules are preserved and require advanced setup',async()=>{const m=await model();const ids=idFactory();const doc=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids).document;doc.outbound_routes[0].destination_pattern='e164_prefix';doc.outbound_routes[0].prefix='55';const before=structuredClone(doc);assert.throws(()=>m.prepareSimpleTrunk(doc,org,{...input(),username:'102'},[extension],ids),/Avançado/);assert.deepEqual(doc,before);});

test('simple screen offers the operator first and renders without the nine-step wizard',async()=>{
 const React=await import('react');const {renderToStaticMarkup}=await import('react-dom/server');const m=await model();const operators=await operatorModel();
 const source=readFileSync('src/features/telephony/presentation/UnionPbxSimpleTrunkSetup.tsx','utf8').replace(/^import .*;$/gm,'');const compiled=await transformWithEsbuild(source,'simple-render.tsx',{loader:'tsx',jsx:'transform',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'});
 const Button=({children,variant,...props})=>React.createElement('button',props,children);const Input=({label,hint,rightAction,...props})=>React.createElement('label',null,label,React.createElement('input',props));
 const Toggle=({label,checked})=>React.createElement("button",{role:"switch","aria-checked":checked},label);const Footer=({children})=>React.createElement("footer",null,children);
 const Select=({options,value,ariaLabel})=>React.createElement('div',{'data-select':ariaLabel},options.find(option=>option.value===value)?.label);
 const Heading=({label})=>React.createElement('span',null,label);const Icon=()=>React.createElement('svg');
 const Section=({title,actions,children})=>React.createElement('section',{'aria-label':title},React.createElement('header',null,title,actions),children);
 const scope={React,useId:React.useId,useRef:React.useRef,useState:React.useState,useEffect:React.useEffect,PbxSection:Section,Eye:Icon,EyeOff:Icon,Plus:Icon,Pencil:Icon,SlidersHorizontal:Icon,PhoneIncoming:Icon,PhoneOutgoing:Icon,Server:Icon,Check:Icon,Trash2:Icon,ArrowLeft:Icon,
  PbxTrunkStatus:Icon,ChannelUsage:Icon,freshObservation:()=>undefined,AdminButton:Button,AdminSelect:Select,FInput:Input,FToggle:Toggle,CrmFieldHeading:Heading,PbxSettingsFooter:Footer,usePbxWizardNavigationLock:()=>false,...m,...operators};
 const Form=new Function(...Object.keys(scope),compiled.code.replace(/^export /gm,'')+'\nreturn UnionPbxSimpleTrunkSetup;')(...Object.values(scope));
 const render=catalog=>renderToStaticMarkup(React.createElement(Form,{organizationId:org,document:empty(),extensions:[{id:extension,label:'Ramal 301'}],operators:catalog,disabled:false,onSave:async()=>true,onAdvanced(){}}));
 const manual=render([]);
 assert.match(manual,/<header>Linhas SIP<button[^>]*>.*?Adicionar conta SIP<\/button><\/header>/,'o botão de nova conta fica no cabeçalho da seção');
 for(const text of ['Operadora','Configurar manualmente','Dados da operadora','Servidor SIP','Usuário SIP','Senha SIP','Ramal 301','Salvar linha'])assert.ok(manual.includes(text),text);
 assert.doesNotMatch(manual,/Etapa 1 de 9|Conferir e ativar|Número telefônico|IPs de sinalização/);assert.match(manual,/type="password"/);assert.match(manual,/role="switch"/);assert.match(manual,/<footer>/);assert.doesNotMatch(manual,/type="checkbox"|<select/);
 const fvx=render([fvxOperator()]);
 for(const text of ['FVX','Número telefônico','Usuário SIP','Senha SIP','Destino das chamadas recebidas','Configurações avançadas'])assert.ok(fvx.includes(text),text);
 assert.doesNotMatch(fvx,/Dados da operadora|<details[^>]*open/);
 assert.doesNotMatch(fvx,/sip2\.fvx\.com\.br/,'parâmetros homologados não são editados pela empresa');
});

test('editing SIP credentials preserves routing graph and connection identity',async()=>{
 const m=await model();const ids=idFactory();const first=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids);
 const original=m.prepareSimpleTrunk(first.document,org,{...input(),username:'102'},[extension],ids).document;
 const before=structuredClone(original);
 const same=m.prepareSimpleTrunkEdit(original,first.connectionId,{...input(),port:5060,transport:'udp'});
 assert.deepEqual(same.document,original);assert.equal(same.identityChanged,false);
 const edited=m.prepareSimpleTrunkEdit(original,first.connectionId,{name:'New name',host:'sip.example.com',username:'103',port:5061,transport:'tls'});
 assert.equal(edited.connectionId,first.connectionId);assert.equal(edited.identityChanged,true);assert.equal(edited.document.connections[0].username,'103');assert.equal(edited.document.connections[0].port,5061);
 assert.deepEqual(edited.document.connections[1],before.connections[1]);
 for(const key of ['providers','contracts','trunks','capacity_pools','dids','groups','outbound_routes'])assert.deepEqual(edited.document[key],before[key],key);
 assert.deepEqual(original,before);
 assert.throws(()=>m.prepareSimpleTrunkEdit(original,first.connectionId,{...input(),username:'102'}),/outra linha/);
 assert.throws(()=>m.prepareSimpleTrunkEdit({...original,routing_enabled:true},first.connectionId,input()),/Desative/);
 assert.throws(()=>m.prepareSimpleTrunkEdit(original,'foreign',input()),/indisponível/);
 assert.throws(()=>m.prepareSimpleTrunkEdit(original,first.connectionId,{...input(),host:'bad;host'}),/Confira/);
 const source=readFileSync('src/features/telephony/presentation/UnionPbxSimpleTrunkSetup.tsx','utf8');
 assert.ok(source.includes('Nova senha SIP'));assert.ok(source.includes('secrets[prepared.connectionId]=account.password'));assert.ok(source.includes('setPassword(\'\')'));
});

test('SIP password visibility is local, masked by default and reset after editing',async()=>{
 for(const path of ['src/features/telephony/presentation/UnionPbxSimpleTrunkSetup.tsx','src/features/telephony/presentation/UnionPbxUniversalTelephony.tsx']){
  const source=readFileSync(path,'utf8');
  assert.match(source,/const \[showPassword,setShowPassword\]=useState\(false\)/);
  assert.match(source,/type=\{showPassword\?"text":"password"\}/);
  assert.match(source,/onClick=\{\(\)=>setShowPassword\(value=>!value\)\}/);
  assert.match(source,/setPassword\(''\);setShowPassword\(false\)/);
  assert.match(source,/aria-label=\{showPassword\?"Ocultar senha":"Mostrar senha"\}/);
  assert.ok((await transformWithEsbuild(source,path,{loader:'tsx',jsx:'automatic'})).code);
 }
});

test('provider-issued short SIP passwords are supported without weakening config safety',()=>{
 const source=readFileSync('src/features/telephony/application/universal-telephony.ts','utf8');
 assert.match(source,/invalid_credential/);
 assert.match(source,/Array\.from\(value\)\.length>256/);
 assert.match(source,/SIP credential format unsupported/);
 const ui=readFileSync('src/features/telephony/presentation/UnionPbxUniversalTelephony.tsx','utf8');
 assert.match(ui,/failure.code==='invalid_credential'\)\{lock.current=false;\}/);
});

test('simple inbound configuration shares exact DID and destination across the same contract only',async()=>{
 const m=await model(),ids=idFactory();
 const a=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids);
 const b=m.prepareSimpleTrunk(a.document,org,{...input(),username:'102'},[extension],ids);
 const previous=structuredClone(b.document),queue={id:'44444444-4444-4444-8444-444444444444',kind:'queue',label:'Atendimento'};
 const settings={enabled:true,numbers:'(79) 3142-2005, +557931422005',networks:'192.0.2.10, 2001:db8::/64',destinationKind:'queue',destinationId:queue.id,source:'to_header',applyToContract:true};
 const next=m.configureSimpleInbound(b.document,a.connectionId,settings,[queue],ids);
 assert.deepEqual(b.document,previous);
 assert.equal(next.dids.length,4);assert.ok(next.connections.every(row=>row.inbound_enabled&&row.outbound_enabled));
 assert.ok(next.dids.every(row=>row.destination_id===queue.id));
 assert.deepEqual(next.connections[0].inbound_cidrs,['192.0.2.10/32','2001:db8::/64']);
 assert.deepEqual(next.capacity_pools,previous.capacity_pools);assert.deepEqual(next.outbound_routes,previous.outbound_routes);
 assert.equal(m.simpleInboundTemplate(next,'sip.example.com').source,'to_header');
 assert.throws(()=>m.configureSimpleInbound(b.document,a.connectionId,{...settings,networks:'0.0.0.0/0'},[queue],ids),/IPs/);
 assert.throws(()=>m.configureSimpleInbound(b.document,a.connectionId,{...settings,destinationId:'foreign'},[queue],ids),/destino/);
 assert.throws(()=>m.configureSimpleInbound({...next,routing_enabled:true},a.connectionId,settings,[queue],ids),/Desative/);
 const result=spawnSync(process.platform==='win32'?'python':'python3',['-c',"import sys,json;sys.path.insert(0,'scripts/union-pbx-agent');from universal_telephony import validate_document;v=json.load(sys.stdin);validate_document(v['document'],v['org'])"],{input:JSON.stringify({org,document:next}),encoding:'utf8'});assert.equal(result.status,0,result.stderr);
});

test('registered account mode stores one public DID rather than the long SIP username',async()=>{
 const m=await model(),ids=idFactory(),a=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids);
 const queue={id:extension,kind:'extension',label:'Ramal'};
 const settings={enabled:true,numbers:'7931422005',networks:'192.0.2.10',destinationKind:'extension',destinationId:extension,source:'registered_account'};
 const next=m.configureSimpleInbound(a.document,a.connectionId,settings,[queue],ids);
 assert.equal(next.providers[0].options.did_source,'registered_account');assert.equal(next.dids[0].number,'7931422005');
 assert.equal(m.simpleInboundTemplate(next,'sip.example.com').source,'registered_account');
 assert.throws(()=>m.configureSimpleInbound(a.document,a.connectionId,{...settings,numbers:'7931422005,7931422006'},[queue],ids),/único/);
});

test('PBX settings open directly and keep only internal navigation and the legacy inbound permission boundary',async()=>{
 const source=readFileSync('src/features/telephony/presentation/UnionPbxSettingsDialog.tsx','utf8');
 assert.match(source,/<AdminModalMenu/);
 assert.match(source,/onBack=\{section==="entrada"&&canManage\?\(\)=>openSection\("troncos"\):undefined\}/);
 assert.match(source,/onOpenInbound=\{canManageInbound\?/);
 assert.match(source,/section==="entrada"\?canManageInbound/);
 assert.doesNotMatch(source,/settingsItems|returnToMenu|aria-label="Configurações do PABX"/);
 assert.ok((await transformWithEsbuild(source,'settings-menu.tsx',{loader:'tsx',jsx:'automatic'})).code);
});

test('receive-only lines need no extensions and no PBX ceiling; outbound added later fills the unset limit',async()=>{
 const m=await model();const ids=idFactory();
 const first=m.prepareSimpleTrunk(empty(),org,{...input(),outbound:false,extensionIds:[],contractLimit:null,optionalInbound:true},[],ids);
 assert.equal(first.document.groups.length,0);assert.equal(first.document.outbound_routes.length,0);
 assert.equal(first.document.connections[0].outbound_enabled,false);
 assert.ok(first.document.capacity_pools.every(pool=>pool.confidence==='provider'&&pool.inbound_limit===null&&pool.outbound_limit===null));
 const second=m.prepareSimpleTrunk(first.document,org,{...input(),username:'102',contractLimit:4,optionalInbound:true},[extension],ids);
 for(const scope of ['organization','provider','contract'])assert.equal(second.document.capacity_pools.find(pool=>pool.scope===scope).outbound_limit,4,scope);
 const third=m.prepareSimpleTrunk(second.document,org,{...input(),username:'103',contractLimit:50,optionalInbound:true},[extension],ids);
 for(const scope of ['organization','provider','contract'])assert.equal(third.document.capacity_pools.find(pool=>pool.scope===scope).outbound_limit,4,'um limite informado nunca aumenta: '+scope);
});

test('IP authentication keeps no SIP user and refuses account-based identification and open networks',async()=>{
 const m=await model();const ids=idFactory();
 const made=m.prepareSimpleTrunk(empty(),org,{...input(),authMode:'ip',username:'ignored'},[extension],ids);
 assert.equal(made.document.connections[0].auth_mode,'ip');assert.equal(made.document.connections[0].username,'');
 const destinations=[{id:extension,kind:'extension',label:'Ramal'}];
 const inbound={enabled:true,numbers:'79999990000',networks:'203.0.113.10',destinationId:extension,destinationKind:'extension',source:'request_uri'};
 assert.equal(m.configureSimpleInbound(made.document,made.connectionId,inbound,destinations,ids).connections[0].inbound_cidrs[0],'203.0.113.10/32');
 assert.throws(()=>m.configureSimpleInbound(made.document,made.connectionId,{...inbound,source:'registered_account'},destinations,ids),/registro/);
 for(const networks of ['0.0.0.0/0','208.0.0.0/8','208.89.0.0/16','2001:db8::/32'])assert.throws(()=>m.configureSimpleInbound(made.document,made.connectionId,{...inbound,networks},destinations,ids),/redes abertas/,networks);
});

test('extensions allowed to dial can be changed or added on an existing line',async()=>{
 const m=await model();const ids=idFactory();const other='55555555-5555-4555-8555-555555555555';
 const made=m.prepareSimpleTrunk(empty(),org,input(),[extension,other],ids);
 assert.deepEqual(m.lineExtensions(made.document,made.connectionId),[extension]);
 assert.equal(m.applyOutboundAccess(made.document,made.connectionId,[extension],[extension,other],ids),made.document);
 const changed=m.applyOutboundAccess(made.document,made.connectionId,[other],[extension,other],ids);
 assert.deepEqual(changed.groups[0].extension_ids,[other]);assert.deepEqual(made.document.groups[0].extension_ids,[extension]);
 assert.throws(()=>m.applyOutboundAccess(made.document,made.connectionId,[],[extension],ids),/ramal/);
 assert.throws(()=>m.applyOutboundAccess(made.document,made.connectionId,['foreign'],[extension],ids),/disponível/);
 const receiveOnly=m.prepareSimpleTrunk(empty(),org,{...input(),outbound:false,extensionIds:[],optionalInbound:true},[],ids);
 receiveOnly.document.connections[0].outbound_enabled=true;
 const enabled=m.applyOutboundAccess(receiveOnly.document,receiveOnly.connectionId,[extension],[extension],ids);
 assert.equal(enabled.groups.length,1);assert.equal(enabled.outbound_routes.length,1);
 assert.equal(enabled.capacity_pools.filter(pool=>pool.scope==='group').length,1);
});

test('operator choices keep the catalog apart from the company own settings',async()=>{
 const m=await model();const o=await operatorModel();const ids=idFactory();
 assert.deepEqual(o.operatorChoices([{...fvxOperator(),status:'draft'}],empty()).map(choice=>choice.source),['manual']);
 const own=m.prepareSimpleTrunk(empty(),org,{...input(),providerName:'Minha operadora',providerOptions:{did_source:'to_header'}},[extension],ids).document;
 const choices=o.operatorChoices([fvxOperator()],own);
 assert.deepEqual(choices.map(choice=>choice.source),['catalog','company','manual']);
 assert.equal(choices[1].profile.host,'sip.example.com');assert.equal(choices[1].profile.options.did_source,'to_header');
 const fvx=m.prepareSimpleTrunk(empty(),org,{...input(),host:'sip2.fvx.com.br',providerName:'FVX',providerOptions:{did_source:'registered_account'}},[extension],ids);
 const after=o.operatorChoices([fvxOperator()],fvx.document);
 assert.deepEqual(after.map(choice=>choice.source),['catalog','manual'],'operadora homologada não vira configuração própria');
 assert.equal(o.choiceForLine(after,fvx.document,fvx.connectionId),'catalog:f');
});

test('connection test never reports calls or registration without evidence',async()=>{
 const m=await model();const o=await operatorModel();const ids=idFactory();const now=Date.parse('2026-12-29T12:00:00Z');
 const made=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids);const document=made.document;
 document.connections[0].inbound_enabled=true;
 const checks=(state,extra={},evidence=[])=>Object.fromEntries(o.connectionChecks({envelope:{document:{...document,routing_enabled:true},status:'applied',observed:{ready:true,connections:[{connection_id:made.connectionId,state,checked_at:new Date(now).toISOString()}]},...extra},connectionId:made.connectionId,evidence,since:now-1000,now}).map(check=>[check.key,check.status]));
 assert.deepEqual(checks('registered'),{reachability:'ok',registration:'ok',sync:'ok',inbound:'waiting',outbound:'waiting'});
 assert.equal(checks('authentication_failed').registration,'fail');assert.equal(checks('authentication_failed').reachability,'ok');
 assert.equal(checks('network_failed').reachability,'fail');assert.equal(checks('network_failed').registration,'waiting');
 assert.equal(checks('unregistered').registration,'fail');assert.equal(checks('registered',{status:'failed'}).sync,'fail');
 assert.equal(checks('registered',{},[{connection_id:made.connectionId,inbound_answered_at:'2026-12-29T11:00:00Z',outbound_answered_at:null}]).inbound,'ok');
 assert.equal(checks('registered',{},[{connection_id:'other',inbound_answered_at:'2026-12-29T11:00:00Z',outbound_answered_at:'2026-12-29T11:00:00Z'}]).outbound,'waiting');
 const stale=o.connectionChecks({envelope:{document:{...document,routing_enabled:true},status:'applied',observed:{ready:true,connections:[{connection_id:made.connectionId,state:'registered',checked_at:new Date(now-600000).toISOString()}]}},connectionId:made.connectionId,evidence:[],since:now,now});
 assert.ok(stale.every(check=>check.status!=='ok'),'observação antiga não vale como teste');
 const inactive=o.connectionChecks({envelope:{document,status:'applied',observed:null},connectionId:made.connectionId,evidence:[],since:now,now});
 assert.deepEqual(inactive.map(check=>check.status),['off','off','waiting','waiting','waiting']);
});


test('commercial carrier is distinct from the technical SIP model, including legacy FVX lines',async()=>{
 const m=await model(),o=await operatorModel(),ids=idFactory();
 const legacy=m.prepareSimpleTrunk(empty(),org,{...input(),host:'sip2.fvx.com.br',providerName:'sip2.fvx.com.br',providerOptions:{did_source:'registered_account'}},[extension],ids);
 const linha={...fvxOperator(),name:'Linha Virtual',technical_profile:'FVX'};
 const peer={...linha,id:'peer',name:'Outra operadora'};
 const choices=o.operatorChoices([peer,linha],legacy.document);
 assert.equal(o.choiceForLine(choices,legacy.document,legacy.connectionId),'catalog:f');
 assert.equal(choices.find(c=>c.key==='catalog:f').profile.technicalProfile,'FVX');
 assert.equal(choices.find(c=>c.key==='catalog:peer').referenceConnectionId,undefined);
 const added=m.prepareSimpleTrunk(legacy.document,org,{...input(),host:linha.host,username:'102',providerName:linha.name,providerNameAliases:o.operatorProviderNames(choices.find(c=>c.key==='catalog:f').profile)},[extension],ids);
 assert.equal(added.document.providers.length,1);
 const other=m.prepareSimpleTrunk(added.document,org,{...input(),host:peer.host,username:'103',providerName:peer.name,providerNameAliases:o.operatorProviderNames(choices.find(c=>c.key==='catalog:peer').profile)},[extension],ids);
 assert.equal(other.document.providers.length,2);
 assert.equal(other.document.contracts.length,2);
 assert.throws(()=>m.prepareSimpleTrunk(legacy.document,org,{...input(),host:peer.host,username:'104',providerName:peer.name,referenceConnectionId:legacy.connectionId},[extension],ids),/mesma operadora/);
});

test('incoming SIP may target a queue directly without a flow',async()=>{
 const m=await model(),ids=idFactory();
 const made=m.prepareSimpleTrunk(empty(),org,input(),[extension],ids);
 const queue='77777777-7777-4777-8777-777777777777';
 const doc=m.configureSimpleInbound(made.document,made.connectionId,{enabled:true,numbers:'7930000000',networks:'208.89.105.205/32',source:'registered_account',destinationKind:'queue',destinationId:queue},[{id:queue,kind:'queue',label:'Fila Geral'}],ids);
 assert.equal(doc.dids[0].destination_kind,'queue');
 assert.equal(doc.dids[0].destination_id,queue);
});

test('two SIP accounts preserve a shared contract of four and individual capacity of two',async()=>{
 const m=await model(),initial=empty(),a=m.prepareSimpleTrunkAccount(initial,org,{...input(),contractLimit:4,optionalInbound:true},2,[extension]);
 const b=m.prepareSimpleTrunkAccount(a.document,org,{...input(),username:'102',contractLimit:4,optionalInbound:true,referenceConnectionId:a.connectionId},2,[extension]);
 assert.equal(b.document.connections.length,2);assert.equal(b.document.contracts.length,1);assert.equal(b.document.groups.length,1);
 for(const pool of b.document.capacity_pools)assert.equal(pool.outbound_limit,['connection','trunk'].includes(pool.scope)?2:4,pool.scope);
 assert.equal(initial.connections.length,0);assert.equal(a.document.connections.length,1);
 assert.throws(()=>m.prepareSimpleTrunkAccount(b.document,org,{...input(),username:'102'},2,[extension]),/já/);
});
