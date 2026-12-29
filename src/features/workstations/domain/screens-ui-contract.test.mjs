import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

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
  assert.ok(viewer.includes("endLive(session, reason)") && viewer.includes("reportLive(this.sessionId"));
  assert.ok(viewer.includes("MAX_RECONNECTS"));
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
  assert.ok(live.includes("stationLiveState(station)") && !live.includes('"Ao vivo"'));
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
  assert.ok(live.includes('const noticeMode = config.data?.screen.notice_mode;'));
  assert.ok(live.includes('live && !config.isError && (noticeMode === "full" || noticeMode === "discreet")'));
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
