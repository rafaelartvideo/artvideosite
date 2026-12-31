import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";

const source=readFileSync("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx","utf8");
const raw=source.slice(source.indexOf("  const refreshMessages=useCallback("),source.indexOf("  useEffect(() => {",source.indexOf("  const refreshMessages=useCallback(")));
const callbackSource=stripTypeScriptTypes(raw);
const key=(conversation,protocol=null,org="org",channel="channel",phone="phone")=>JSON.stringify(["operator",org,channel,phone,conversation,protocol]);
const row=(conversation,id=conversation,org="org")=>({id,conversation_id:conversation,organization_id:org,sent_at:"2026-12-30T12:00:00Z"});

function harness(){
  const refs={selectedMessageScopeRef:{current:key("A")},messageIdentity:{current:0},olderMessageIdentity:{current:0},messageHistoryLoadedRef:{current:false},messageCursorRef:{current:null},scrollRef:{current:null},followLatestRef:{current:true}};
  const calls=[],errors=[],loading=[],olderLoading=[];
  let snapshot=null, resolved=null;
  const base={activeOrganizationId:"org",activeChannelId:"channel",activeChannelPhone:"phone",channelReady:true,canView:true,user:{id:"operator"},
    ...refs,useCallback:fn=>fn,
    listUnionWhatsAppMessages:(...args)=>new Promise((resolve,reject)=>calls.push({args,resolve,reject})),
    setMessageSnapshot:fn=>{snapshot=typeof fn==="function"?fn(snapshot):fn;},
    setMessagesLoading:value=>loading.push(value),setMessagesOlderLoading:value=>olderLoading.push(value),
    setMessagesResolvedId:id=>{resolved=id;},setMessagesErrorId:()=>{},setHistoryUnavailableId:()=>{},setMessagesHasMore:()=>{},
    reportError:error=>errors.push(error),systemErrorMessage:error=>String(error),requestAnimationFrame:fn=>fn(),
  };
  function callbacks(conversation,protocol=null){
    const args={...base,selectedId:conversation,selectedMessageScope:key(conversation,protocol),protocolFilter:protocol?{id:protocol}:null,
      messageSnapshot:snapshot,messagesHasMore:true,messagesOlderLoading:false};
    return new Function(...Object.keys(args),callbackSource+";return {refreshMessages,loadOlderMessages};")(...Object.values(args));
  }
  function select(conversation,protocol=null){
    refs.selectedMessageScopeRef.current=key(conversation,protocol);
    refs.messageIdentity.current++;
    refs.olderMessageIdentity.current++;
    refs.messageHistoryLoadedRef.current=false;
    refs.messageCursorRef.current=null;
    snapshot=null;resolved=null;
    return callbacks(conversation,protocol);
  }
  const page=(items)=>({items,hasMore:true,nextCursor:{id:"cursor",sent_at:"2026-12-30T12:00:00Z"}});
  return {calls,errors,loading,olderLoading,refs,callbacks,select,page,snapshot:()=>snapshot,resolved:()=>resolved};
}

test("late A response and old send cannot supersede B or merge their messages",async()=>{
  const h=harness(),a=h.callbacks("A"),first=a.refreshMessages("A");
  const b=h.select("B"),second=b.refreshMessages("B");
  h.calls[1].resolve(h.page([row("B"),row("A","foreign"),row("B","other-org","other")]));
  await second;
  h.calls[0].resolve(h.page([row("A")]));
  await first;
  await a.refreshMessages("A",true);
  assert.equal(h.calls.length,2);
  assert.equal(h.resolved(),"B");
  assert.deepEqual(h.snapshot(),{scope:key("B"),items:[row("B")]});
});

test("realtime refresh only merges current history; switching protocols rejects old refresh",async()=>{
  const h=harness(),a=h.callbacks("A"),initial=a.refreshMessages("A");
  h.calls[0].resolve(h.page([row("A","one")]));await initial;
  const silent=a.refreshMessages("A",true);
  h.calls[1].resolve(h.page([row("A","two"),row("B")]));await silent;
  assert.deepEqual(h.snapshot().items.map(item=>item.id),["one","two"]);
  const outdated=a.refreshMessages("A",true);
  const filtered=h.select("A","protocol"),next=filtered.refreshMessages("A");
  h.calls[3].resolve(h.page([row("A","filtered")]));await next;
  h.calls[2].reject(new Error("old connection"));await outdated;
  assert.deepEqual(h.snapshot(),{scope:key("A","protocol"),items:[row("A","filtered")]});
  assert.equal(h.errors.length,0);
});

test("old pagination cannot mix with or clear the new conversation loading",async()=>{
  const h=harness(),a=h.callbacks("A"),initial=a.refreshMessages("A");
  h.calls[0].resolve(h.page([row("A")]));await initial;
  const older=h.callbacks("A").loadOlderMessages();
  const b=h.select("B"),newer=b.refreshMessages("B");
  h.calls[2].resolve(h.page([row("B")]));await newer;
  const olderB=h.callbacks("B").loadOlderMessages();
  h.calls[1].resolve(h.page([row("A","olderA")]));await older;
  assert.deepEqual(h.olderLoading,[true,true]);
  assert.deepEqual(h.snapshot().items,[row("B")]);
  h.calls[3].resolve(h.page([row("B","olderB")]));await olderB;
  assert.deepEqual(h.olderLoading,[true,true,false]);
  assert.deepEqual(h.snapshot().items.map(item=>item.id),["B","olderB"]);
});

test("rendering independently refuses a previous conversation or protocol snapshot",()=>{
  const p=source.indexOf("  const messages=useMemo(");
  const end=source.indexOf("  useEffect(",p);
  const snippet=stripTypeScriptTypes(source.slice(p,end));
  const render=(snapshot,scope)=>new Function("useMemo","messageSnapshot","selectedMessageScope","activeOrganizationId","selectedId",snippet+";return messages;")(fn=>fn(),snapshot,scope,"org","B");
  assert.deepEqual(render({scope:key("A"),items:[row("A")]},key("B")),[]);
  assert.deepEqual(render({scope:key("B"),items:[row("B"),row("A")]},key("B")),[row("B")]);
  assert.deepEqual(render({scope:key("B"),items:[row("B")]},key("B","protocol")),[]);
  assert.match(source,/messageSnapshot\?\.scope!==selectedMessageScope/);
});
