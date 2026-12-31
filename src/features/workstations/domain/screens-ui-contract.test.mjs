import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const read = path => readFileSync(`src/features/workstations/${path}`, "utf8");
const viewer = read("infrastructure/live-viewer.ts");
const gateway = read("infrastructure/screens.gateway.ts");
const page = read("presentation/WorkstationsPage.tsx");
const live = read("presentation/LiveTab.tsx");
const captures = read("presentation/CapturesTab.tsx");
const settings = read("presentation/ScreenSettings.tsx");
const dialog = read("presentation/LiveViewerDialog.tsx");
const settingsDialog = read("presentation/WorkstationSettingsDialog.tsx");
const stations = read("presentation/StationsTab.tsx");
const link = read("presentation/LinkComputerDialog.tsx");

test("o visualizador usa canal privado só para sinalização e WebRTC para os quadros", () => {
  assert.ok(viewer.includes("private: true"));
  assert.ok(viewer.includes('event: "offer"') && viewer.includes('event: "ice"') && viewer.includes("RTCPeerConnection"));
  assert.ok(viewer.includes('createDataChannel("uw"'));
  assert.ok(!/service_role|SERVICE_ROLE/.test(viewer + gateway));
  // os quadros nunca passam pelo Realtime
  assert.ok(!/broadcast[^;]*frame/i.test(viewer));
});

test("a sessão é sempre encerrada no banco e reportada periodicamente", () => {
  assert.ok(viewer.includes("endLive(session, reason)") && viewer.includes("reportLive(sessionId") && viewer.includes("this.sessionId !== sessionId"));
  assert.ok(viewer.includes("MAX_RECONNECTS"));
  // a negociação tem prazo, o motivo vai para a auditoria e o contador só zera com vídeo (sem repetir para sempre)
  assert.ok(viewer.includes("Date.now() - this.offeredAt > NEGOTIATION_TIMEOUT_MS") && viewer.includes("await this.teardown(code)"));
  assert.ok(viewer.includes("this.gotFrame = true; this.reconnects = 0;") && !viewer.includes("this.channelOpenedAt = Date.now(); this.reconnects = 0;"));
  // o "bye" do computador pelo canal de sinalização traz o motivo, e fechar durante a reconexão não reabre a sessão
  assert.ok(viewer.includes('channel.on("broadcast", { event: "bye" }') && viewer.includes("if (generation !== this.monitorRestartGeneration) return;"));
  assert.ok(dialog.includes('addEventListener("pagehide"') && dialog.includes("void viewer.stop()"));
});

test("a tela ao vivo identifica o caminho e avisa quando o TURN não está configurado", () => {
  assert.ok(viewer.includes('"relay"') && viewer.includes('"direct"'));
  assert.ok(dialog.includes("O servidor TURN não está configurado"));
  assert.ok(settings.includes("Testar conectividade") && settings.includes("srflx") && settings.includes("relay"));
});

test("as abas e ações respeitam as permissões específicas", () => {
  for (const permission of ["workstations.screens.live", "workstations.captures.view", "workstations.captures.delete", "workstations.stream.manage", "workstations.updates.manage"]) {
    assert.ok(page.includes(`"${permission}"`), permission);
  }
  assert.ok(page.includes("canLive ?") && page.includes("canCaptures ?") && page.includes("canDeleteCaptures"));
  assert.ok(captures.includes("canDelete &&"));
});

test("capturas abrem só por URL temporária e a tela não promete o que não existe", () => {
  assert.ok(captures.includes("viewCaptures") && !captures.includes("getPublicUrl"));
  assert.ok(!page.includes("A captura de tela não existe"));
  assert.ok(settingsDialog.includes("<PrivacySection />") && settings.includes("Não existe captura de teclado"));
  assert.ok(!settings.includes("nem controle remoto"), "o texto antigo, de antes do suporte remoto, não pode voltar");
});

test("cabeçalho compacto: voltar, título e configurações em modal, sem aba de configurações", () => {
  assert.ok(page.includes("<OperationPageHeader onBack={onBack}") && page.includes('ariaLabel="Configurações"'));
  assert.ok(!page.includes('label: "Configurações"') && !page.includes("subtitle="));
  assert.ok(settingsDialog.includes("<AdminModalMenu") && settingsDialog.includes("Há alterações não salvas."));
  for (const title of ["Monitoramento", "Transmissão", "Capturas", "Controle remoto", "Avisos", "Atualizações", "Privacidade e retenção"]) {
    assert.ok(settingsDialog.includes(`title: "${title}"`), title);
  }
});

test("abrir o monitoramento não inicia vídeo e o cartão não afirma 'Ao vivo' só porque há sessão", () => {
  assert.ok(live.includes("watching.includes(station.id)") && live.includes("previous.includes(station.id)") && live.includes("preview={active ? <LiveViewerDialog"));
  assert.ok(!live.includes("new LiveViewer("));
  assert.ok(live.includes("stationLiveState({ ...station, degraded: faults.length > 0 })") && !live.includes('"Ao vivo"'));
});

test("estações em tabela com menu por linha e configuração individual limitada pela empresa", () => {
  for (const column of ["Computador", "Status", "Usuário do Windows", "SO", "Última conexão", "Versão do agente", "CPU", "Memória", "Impressão", "Monitoramento", "Ações"]) {
    assert.ok(stations.includes(`>${column}</th>`), column);
  }
  for (const action of ["Visualizar tela", "Iniciar suporte remoto", "Inventário", "Configurar estação", "Renomear", "Atualizar agente", "Revogar vínculo"]) {
    assert.ok(stations.includes(action), action);
  }
  assert.ok(stations.includes("<PaginationBar") && stations.includes("<TopTableScrollbar />"));
  assert.ok(stations.includes("if (!enabled) return { checked: false, locked: true"), "a estação não libera o que a empresa desligou");
});

test("código de vínculo: somente leitura, com copiar no campo, revogável e fora de logs", () => {
  assert.ok(link.includes("readOnly") && link.includes("rightAction=") && link.includes("revokePendingCode"));
  assert.ok(!/console\./.test(link));
});

test("o controle remoto só envia comandos com permissão da sessão e área de transferência só por clique", () => {
  assert.ok(dialog.includes('mode === "support" && live && control && status.grants.input'));
  assert.ok(dialog.includes("viewerRef.current?.releaseInput()"));
  assert.equal((dialog.match(/clipboard\.readText\(\)/g) || []).length, 1);
  assert.ok(dialog.includes("onClick={() => sendLocalClipboard()}"));
});

test("agente anterior: a qualidade vai como perfil que ele entende e os ajustes que ele ignora ficam escondidos", () => {
  const viewer = read("infrastructure/live-viewer.ts");
  assert.ok(viewer.includes("legacy: message.mode === undefined"), "o agente anterior não informa o modo no hello");
  assert.ok(viewer.includes("this.status.legacy ? profileMessage(legacyProfile(profile)) : tuneMessage(fps, width, profile)"));
  const dialog = read("presentation/LiveViewerDialog.tsx");
  assert.ok(dialog.includes('{!status.legacy && <div className="w-48">') && dialog.includes('{!status.legacy && <div className="w-32">'));
  assert.ok(dialog.includes("status.legacy ? LEGACY_QUALITY_OPTIONS"));
});

test("visualizador limita escolhas à política da empresa e reaplica configuração ao reconectar", () => {
  assert.ok(dialog.includes("policy?.live_max_fps ?? 60"));
  assert.ok(dialog.includes("n <= maxFps") && dialog.includes("o.width <= maxWidth"));
  assert.ok(dialog.includes("Limites da empresa:"));
  assert.ok(dialog.includes("viewerRef.current?.tune(effectiveFps, effectiveWidth, quality)"));
  assert.ok(dialog.includes("[live, effectiveFps, effectiveWidth, quality]"));
  assert.ok(live.includes("organizationId={organizationId} station=") && stations.includes("organizationId={organizationId} station="));
});

test("janela destacada reaproveita a sessão e a mídia, com teclado na janela atual", () => {
  assert.ok(dialog.includes("useDetachedAdminWindow(titleText)"));
  assert.ok(dialog.includes('<ExternalLink size={16}/> Destacar janela</AdminButton>'));
  assert.ok(dialog.includes("createPortal(") && dialog.includes("Reintegrar ao CRM"));
  assert.ok(dialog.includes("video.srcObject = stream") && dialog.includes("attachVideoStream(node, streamRef.current)"));
  assert.ok(dialog.includes("ref={bindVideo}") && dialog.includes("void video.play()"));
  assert.ok(dialog.includes('uiWindow.addEventListener("keydown"') && dialog.includes('uiWindow.addEventListener("blur"'));
  assert.ok(dialog.includes('variant="tertiary" onClick={() => setMode'));
});

test("barras ocupam espaço próprio e escondem juntas em tela cheia", () => {
  assert.ok(dialog.includes('fullscreen && toolbarHidden ? "hidden" : "flex"'));
  assert.ok(!dialog.includes("absolute inset-x-0 top-0 z-10"));
  assert.ok(dialog.includes("relative flex min-h-0 flex-1 items-center"));
  assert.ok(dialog.includes('mode === "support" && <div className="flex w-full'));
  assert.ok(dialog.includes("e.clientY < 48"));
});

test("configurações registram os salvamentos no rodapé único e preservam permissões", () => {
  const draft = read("presentation/settings-draft.tsx");
  const updates = read("presentation/UpdatesTab.tsx");
  assert.ok(settingsDialog.includes("headerActions=") && settingsDialog.includes("footer="));
  assert.ok(settingsDialog.includes("for (const action of pending) await action.save()"));
  assert.ok(draft.includes("createPortal(") && draft.includes("register?.(id"));
  assert.equal((settings.match(/<HeaderToggle/g) || []).length, 5);
  assert.ok(!settings.includes(">Salvar</AdminButton>"));
  assert.ok(updates.includes("{canManage && <SaveRow"));
  assert.ok(settings.includes("{can && <SaveRow"));
});

test("mensagem personalizada só é anunciada no visualizador quando o aviso completo está habilitado", () => {
  assert.ok(dialog.includes('policy?.notice_mode === "full" && status.notice && live'));
  assert.ok(settings.includes('disabled={draft.notice_mode !== "full"}'));
});

 test("miniaturas são independentes, limitadas pela política e não iniciadas automaticamente", () => {
  assert.ok(live.includes('const previewAllowed = live && !config.isError;'));
  assert.ok(!live.includes('notice_mode'), "o modo de aviso não interfere na disponibilidade da visualização");
  assert.ok(live.includes('watching.length < maxSessions'));
  assert.ok(live.includes('previous.filter(value => value !== id)'));
  assert.ok(dialog.includes('useState(preview ? 30 : 0)') && dialog.includes('Math.min(fps, maxFps)'));
  assert.ok(dialog.includes('useState(preview ? 1280 : 0)') && dialog.includes('Math.min(width, maxWidth)'));
  assert.ok(dialog.includes('preview.onCollapse()'));
  assert.ok(dialog.includes('status.fps} FPS'));
  assert.ok(dialog.includes('onClick={() => preview?.onExpand()}'));
  assert.ok(dialog.includes('status.grants.input && !compact'));
});

test("expandir monta a superfície com o mesmo MediaStream, preserva o quadro e não renegocia automaticamente", () => {
  assert.equal((dialog.match(/ref=\{bindVideo\}/g) || []).length, 2);
  assert.equal((dialog.match(/ref=\{bindCanvas\}/g) || []).length, 2);
  assert.ok(dialog.includes("attachVideoStream(node, streamRef.current)"));
  assert.ok(dialog.includes("video.srcObject = stream") && dialog.includes("void video.play()"));
  assert.ok(dialog.includes("drawImage(previous, 0, 0)") && dialog.includes("!videoReady && hasSnapshot"));
  assert.ok(dialog.includes("onPlaying={() => setVideoReady(true)}"));
  assert.ok(dialog.includes("[station.id, mode, attempt, attachVideoStream]"));
  assert.ok(!dialog.includes("effectiveFps = compact") && !dialog.includes("effectiveWidth = compact"));
});

test("seletor da miniatura e do modal usam o monitor confirmado, sem trocar de sessão ao expandir", () => {
  assert.ok(dialog.includes('ariaLabel="Trocar monitor"'));
  assert.ok(dialog.includes('DropdownMenuRadioGroup value={String(status.monitor)} onValueChange={selectMonitor}'));
  assert.ok(dialog.includes('value={String(status.monitor)} options={monitorOptions} disabled={!live || switchingMonitor}'));
  assert.ok(dialog.includes('{monitorMenu}\n      <AdminIconButton ariaLabel="Expandir transmissão"'));
  assert.ok(dialog.includes('status.pendingMonitor !== null') && dialog.includes('Trocando de monitor…'));
  assert.ok(viewer.includes('this.set({ pendingMonitor: index })'));
  assert.ok(!viewer.includes('this.set({ monitor: index })'));
  assert.ok(viewer.includes('await this.teardown("viewer_closed")') && viewer.includes('generation !== this.monitorRestartGeneration'));
  assert.ok(viewer.includes('monitorSwitchAck: message.monitorSwitchAck === true'));
});

function monitorHarness(ack, mode = "view") {
  const methods=viewer.slice(viewer.indexOf("  private clearMonitorSwitchTimer()"),viewer.indexOf("  /** Mouse e teclado",viewer.indexOf("  private clearMonitorSwitchTimer()")));
  const onText=viewer.slice(viewer.indexOf("  private onText("),viewer.indexOf("  private onFileMessage("));
  const code=stripTypeScriptTypes("class Harness {"+methods+onText+"}");
  const Instance=new Function("monitorMessage","parseDeviceMessage","legacyProfile","profileMessage","NO_GRANTS",code+";return Harness;")(
    index=>JSON.stringify({t:"monitor",i:index}),JSON.parse,()=>"normal",()=>null,{input:false,clipboard:false,files_send:false,files_receive:false});
  const instance=new Instance();
  const calls=[];
  Object.assign(instance,{mode,monitor:0,status:{state:"live",monitor:0,monitors:2,pendingMonitor:null,monitorSwitchAck:ack},monitorSwitchTimer:null,monitorRestartGeneration:0,
    set(patch){this.status={...this.status,...patch};},
    send(value){calls.push(JSON.parse(value));return true;},
    releaseInput(){}, async teardown(){calls.push("end");}, async start(){calls.push(["start",this.monitor]);}
  });
  return {instance,calls};
}

test("troca confirmada: seleciona apenas quando o agente responde e não aceita índice inválido",()=>{
  const {instance,calls}=monitorHarness(true);
  assert.equal(instance.setMonitor(2),false);
  assert.equal(instance.setMonitor(1),true);
  assert.equal(instance.status.monitor,0);
  assert.equal(instance.status.pendingMonitor,1);
  assert.deepEqual(calls,[{t:"monitor",i:1}]);
  assert.equal(instance.setMonitor(0),false);
  instance.onText(JSON.stringify({t:"hello",monitors:2,monitor:1,monitorSwitchAck:true,mode:"view"}));
  assert.equal(instance.status.monitor,1);
  assert.equal(instance.status.pendingMonitor,null);
  assert.equal(instance.monitorSwitchTimer,null);
});

test("agente antigo e suporte remoto encerram a sessão anterior antes de abrir outra com o monitor escolhido",async()=>{
  for (const [ack,mode] of [[false,"view"],[true,"support"]]) {
    const {instance,calls}=monitorHarness(ack,mode);
    assert.equal(instance.setMonitor(1),true);
    assert.equal(instance.status.state,"reconnecting");
    assert.equal(instance.status.pendingMonitor,1);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,["end",["start",1]]);
  }
});
