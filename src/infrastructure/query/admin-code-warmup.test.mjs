import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
import {scheduleOrderCodeWarmup, scheduleAdaptiveWarmup, permittedWarmModules, moduleAtPath, rankWarmModules, readUsage, recordModuleVisit, usageStorageKey} from '../../features/admin-shell/application/admin-code-warmup.mjs';
test('idle warmup loads one module only when authorized and foreground on adequate network',()=>{
  let callback,loads=0;const env={document:{hidden:false},navigator:{onLine:true,connection:{effectiveType:'4g'}},requestIdleCallback(fn){callback=fn;return 1;},cancelIdleCallback(){}};
  const stop=scheduleOrderCodeWarmup(true,()=>{loads++;},env);callback({timeRemaining:()=>20});assert.equal(loads,1);stop();
  env.navigator.connection.saveData=true;scheduleOrderCodeWarmup(true,()=>{loads++;},env);assert.equal(loads,1);
});
test('cancelled, unauthorized, hidden and busy idle callbacks never preload',()=>{
  let callback,loads=0;const env={document:{hidden:false},navigator:{onLine:true},requestIdleCallback(fn){callback=fn;return 1;},cancelIdleCallback(){}};
  scheduleOrderCodeWarmup(false,()=>loads++,env);assert.equal(callback,undefined);
  const stop=scheduleOrderCodeWarmup(true,()=>loads++,env);stop();callback({timeRemaining:()=>20});assert.equal(loads,0);
  scheduleOrderCodeWarmup(true,()=>loads++,env);callback({timeRemaining:()=>0});assert.equal(loads,0);
  scheduleOrderCodeWarmup(true,()=>loads++,env);env.document.hidden=true;callback({timeRemaining:()=>20});assert.equal(loads,0);
});

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function environment() {
  const storage = new Map(), timers = new Map(), idle = new Map();
  let sequence = 0;
  return {
    navigator: { onLine: true, connection: { effectiveType: '4g' } },
    document: { hidden: false },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    setTimeout(fn) { const id = ++sequence; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestIdleCallback(fn) { const id = ++sequence; idle.set(id, fn); return id; },
    cancelIdleCallback(id) { idle.delete(id); },
    async tick(timeRemaining = 20) {
      for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
      for (const [id, fn] of [...idle]) { idle.delete(id); fn({ timeRemaining: () => timeRemaining }); }
      await flush();
    },
  };
}
const newState = () => ({ attempted: new Set(), dataStarted: false, inFlight: false });

test('history is scoped to user/company, ranks frequency/recency and excludes unauthorized modules', () => {
  const env = environment(), now = Date.now();
  const alice = usageStorageKey('alice', 'A'), bob = usageStorageKey('bob', 'A'), otherOrg = usageStorageKey('alice', 'B');
  recordModuleVisit(env, alice, 'orders', now - 100);
  recordModuleVisit(env, alice, 'orders', now);
  recordModuleVisit(env, alice, 'whatsapp', now);
  assert.equal(rankWarmModules(readUsage(env, alice, now), ['whatsapp', 'orders'], now)[0].key, 'orders');
  assert.deepEqual(readUsage(env, bob), {});
  assert.deepEqual(readUsage(env, otherOrg), {});
  assert.deepEqual(rankWarmModules(readUsage(env, alice, now), ['whatsapp'], now).map(x => x.key), ['whatsapp']);
  assert.deepEqual(readUsage(env, alice, now + 31 * 86400000), {});
  assert.deepEqual(rankWarmModules({}, ['customers', 'orders'], now), [{ key: 'customers', score: 0 }]);
  assert.equal(moduleAtPath('/admin/orders/id/edit'), 'orders');
  assert.equal(moduleAtPath('/admin/tools/union-whatsapp'), 'whatsapp');
  assert.equal(moduleAtPath('/admin/tools/union-pbx/gravacoes'), 'pbx');
  assert.equal(moduleAtPath('/admin/whatsapp-destacado/id'), null);
  assert.deepEqual(permittedWarmModules(() => true, () => false), []);
  assert.deepEqual(permittedWarmModules(() => false, () => true), []);
  const allowed=permittedWarmModules(k=>['orders','whatsapp','customers','pbx'].includes(k),
    k=>['orders.view','whatsapp.inbox.view','customers.view','pbx.view'].includes(k));
  assert.deepEqual(allowed, ['orders','pbx']); // Menu permissions are mandatory.
});

test('warmup is sequential, waits for Home after one early learned chunk, and budgets one first page', async () => {
  const env = environment(), state = newState(), loads = [], pages = [];
  let ready = false, busy = false, resolveFirst;
  const stop = scheduleAdaptiveWarmup({
    eligible: true, candidates: ['orders','customers','pbx','finance'].map(key=>({key,score:3})),
    state, isBusy:()=>busy, isHomeReady:()=>ready,
    preload:key=>{loads.push(key); if(key==='orders')return new Promise(resolve=>{resolveFirst=resolve;});},
    warmData:async(key,stillIdle)=>{if(stillIdle())pages.push(key);},
  },env);
  await env.tick(); assert.deepEqual(loads,['orders']);
  await env.tick(); assert.equal(loads.length,1); // In-flight chunk.
  resolveFirst(); await flush();
  await env.tick(); assert.equal(loads.length,1); // Home is not ready.
  ready=true; busy=true; await env.tick(); assert.equal(loads.length,1);
  busy=false; await env.tick(); await env.tick(); await env.tick();
  assert.deepEqual(loads,['orders','customers','pbx']);
  assert.deepEqual(pages,['orders']);
  stop();
});

test('slow networks, hidden tabs, foreground activity and cleanup avoid speculative work', async () => {
  for (const reason of ['disabled','saveData','3g','hidden','offline','busy','cancelled','lowIdle','cold']) {
    const env=environment(), loads=[], state=newState();
    if(reason==='saveData')env.navigator.connection.saveData=true;
    if(reason==='3g')env.navigator.connection.effectiveType='3g';
    if(reason==='hidden')env.document.hidden=true;
    if(reason==='offline')env.navigator.onLine=false;
    const stop=scheduleAdaptiveWarmup({eligible:reason!=='disabled',candidates:[{key:'orders',score:reason==='cold'?0:2}],state,
      isBusy:()=>reason==='busy',isHomeReady:()=>reason!=='cold',preload:key=>loads.push(key),warmData:key=>loads.push(key)},env);
    if(reason==='cancelled')stop();
    await env.tick(reason==='lowIdle'?0:20);
    assert.deepEqual(loads,[],reason);stop();
  }
});

test('cold start and lack of idle API are safe: one fallback after Home, never data', async()=>{
  const env=environment(), state=newState(), loads=[];
  delete env.requestIdleCallback;
  let ready=false;
  const stop=scheduleAdaptiveWarmup({eligible:true,candidates:[{key:'orders',score:0}],state,
    isBusy:()=>false,isHomeReady:()=>ready,preload:key=>loads.push(key),warmData:key=>loads.push('data:'+key)},env);
  await env.tick();assert.deepEqual(loads,[]);
  ready=true;await env.tick();await env.tick();await env.tick();
  assert.deepEqual(loads,['orders']);stop();
});

test('real warmup component checks login, access window, terms, tenant and route before scheduling', async()=>{
  const source=readFileSync('src/features/admin-shell/application/AdminCodeWarmup.tsx','utf8');
  const {code}=await transform(source.slice(source.indexOf('type WarmupState')).replace('export function','function')+'\nreturn AdminCodeWarmup;', {loader:'tsx'});
  for(const entry of [
    {expected:true},{loading:true},{accessError:'error'},{accessWindow:{allowed:false}},
    {pendingTerms:[{}]},{session:null},{activeOrganization:null},{activeOrganization:{is_platform_operator:true}},
    {role:{driver_portal_only:true}},{role:{name:'Motorista'}},{path:'/admin/motorista'},
    {path:'/admin/whatsapp-destacado/id'},{path:'/admin/finance'},
    {search:'?org=B',organizations:[{organization_id:'B',is_direct_member:true}]},
    {hasPermission:()=>false},{hasModule:()=>false},
  ]){
    const schedules=[],env=environment(),cleanups=[];
    const Component=new Function('useEffect','useRef','useLocation','useAuth','useQueryClient','prefetchAdminModule',
      'moduleAtPath','permittedWarmModules','rankWarmModules','readUsage','recordModuleVisit','scheduleAdaptiveWarmup','usageStorageKey','window','document',code)(
        fn=>cleanups.push(fn()),value=>({current:value}),()=>({pathname:entry.path||'/admin',search:entry.search||''}),
        ()=>({loading:false,session:{user:{id:'user'}},activeOrganizationId:'A',activeOrganization:{},
          accessWindow:{allowed:true},pendingTerms:[],organizations:[],role:{},hasPermission:()=>true,hasModule:()=>true,...entry}),
        ()=>({isFetching:()=>0}),()=>{},moduleAtPath,permittedWarmModules,rankWarmModules,readUsage,recordModuleVisit,
        config=>{schedules.push(config);return ()=>{};},usageStorageKey,env,env.document);
    assert.equal(Component(),null);
    assert.equal(schedules.length,entry.expected?1:0,JSON.stringify(entry));
    cleanups.forEach(fn=>fn?.());
  }
});

test('data warmup writes the exact normal list key, bounded first page and same repository', async()=>{
  const source=readFileSync('src/features/admin-shell/application/admin-data-warmup.ts','utf8');
  const {code}=await transform(source.slice(source.indexOf('export function initialOrdersPageFilters')).replaceAll('export function','function').replaceAll('export async function','async function')+
    '\nreturn {prefetchInitialAdminPage,initialOrdersPageFilters,initialRegistrationsPageFilters};',{loader:'ts'});
  const env=environment(), calls=[];
  const module=new Function('queryKeys','initialPageSize','DEFAULT_ADMIN_PAGE_SIZE_OPTIONS','ADMIN_PAGE_SIZE_STORAGE_KEY',
    'listServiceOrdersPageWithCustomerName','listRegistrationsPage','window',code)(
      {orders:{list:filters=>['orders','list',filters]},registrations:{list:org=>['registrations','list',org]}},
      ()=>30,[], 'page-size',filters=>({type:'orders',filters}),filters=>({type:'registrations',filters}),env);
  const client={isFetching:()=>0,prefetchQuery:async options=>calls.push([options.queryKey,options.retry,await options.queryFn()])};
  await module.prefetchInitialAdminPage(client,'orders','A');
  await module.prefetchInitialAdminPage(client,'customers','B');
  assert.deepEqual(calls[0],[['orders','list',{
    organizationId:'A',page:1,pageSize:30,osNumberSearch:'',externalOsSearch:'',customerNameSearch:'',
    documentSearch:'',serialNumberSearch:'',responsibleIds:[],statusIds:[],situationIds:[],orderType:'',
    serviceTypeIds:[],states:[],stateNames:[],cities:[],neighborhoods:[],dateFrom:'',dateTo:'',sort:'',matchOrderNumberOrExternal:false,
  }],false,{type:'orders',filters:module.initialOrdersPageFilters('A')}]);
  assert.deepEqual(calls[1][0],['registrations','list','B',{
    page:1,pageSize:30,nameSearch:'',documentSearch:'',roleFilter:'all',statusFilter:'all',creatorFilter:'all',
    createdDate:'',sortOrder:'',employeeOnly:false,
  }]);
  assert.equal(calls[1][2].filters.organizationId,'B');
  assert.equal(calls[1][2].filters.page,1);
  env.localStorage.setItem('os_view_mode','kanban');
  await module.prefetchInitialAdminPage(client,'orders','A');
  await module.prefetchInitialAdminPage({...client,isFetching:()=>1},'customers','B');
  await module.prefetchInitialAdminPage(client,'pbx','A');
  assert.equal(calls.length,2);
  // Guard against future changes to the screen's default list keys.
  const orders=readFileSync('src/features/orders/application/useOrderFilters.ts','utf8');
  const orderKey=orders.slice(orders.indexOf('const queryFilters ='),orders.indexOf('const listKey ='));
  for(const key of Object.keys(module.initialOrdersPageFilters('A')))assert.match(orderKey,new RegExp('\\b'+key+'\\b'));
  assert.match(orders,/const listPageSize = 30/);
  assert.match(orders,/const listKey = queryKeys\.orders\.list\(queryFilters\)/);
  const regs=readFileSync('src/features/registrations/presentation/TabRegistrations.tsx','utf8');
  const regKey=regs.slice(regs.indexOf('const listKey ='),regs.indexOf('const registrationsQuery'));
  for(const key of Object.keys(module.initialRegistrationsPageFilters(30)))assert.match(regKey,new RegExp('\\b'+key+'\\b'));
  assert.match(regs,/Math\.max\(30, initialPageSize\(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 10\)\)/);
});
