using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace UnionWorld.Agent.Core.Live;

/// <summary>
/// Executa uma transmissão de tela por vez. O computador só inicia quando o banco confirma a sessão (aceite), usa
/// credenciais ICE temporárias, sinaliza pelo Realtime (nunca envia vídeo por ele) e encerra sozinho quando o
/// visualizador sai, a conexão cai, o servidor encerra ou a política deixa de permitir.
/// </summary>
public sealed class LiveSessionManager
{
    readonly IDeviceGateway gateway;
    readonly IRealtimeConnection realtime;
    readonly IScreenCapture screen;
    readonly ISharingIndicator indicator;
    readonly IRtcPeerFactory peers;
    readonly IVideoEncoderFactory? encoders;
    readonly SupportServices? support;
    readonly Action<string> log;
    bool h264Broken; // um codificador H.264 que falhou não é oferecido de novo até o agente reiniciar
    readonly object gate = new();
    CancellationTokenSource? current;
    Guid? currentId;
    LiveLimits limits = LiveLimits.Default;
    string notice = ScreenSync.DefaultNotice;

    public LiveStatus Status { get; private set; } = new(false, null, null, 0, 0, 0, 0, null);
    public event Action<LiveStatus>? StatusChanged;
    public TimeSpan Tick { get; init; } = TimeSpan.FromMilliseconds(15);
    public TimeSpan NoOfferTimeout { get; init; } = TimeSpan.FromSeconds(60);
    public TimeSpan ConnectTimeout { get; init; } = TimeSpan.FromSeconds(30);
    /// <summary>Conexão estabelecida sem o canal de dados abrir: sem este limite a sessão ficava aberta para sempre.</summary>
    public TimeSpan ChannelTimeout { get; init; } = TimeSpan.FromSeconds(25);
    public TimeSpan StallTimeout { get; init; } = TimeSpan.FromSeconds(15);
    public TimeSpan ReportEvery { get; init; } = TimeSpan.FromSeconds(5);
    public TimeSpan ConsentTimeout { get; init; } = TimeSpan.FromSeconds(60);

    public LiveSessionManager(IDeviceGateway gateway, IRealtimeConnection realtime, IScreenCapture screen, ISharingIndicator indicator, IRtcPeerFactory peers, Action<string>? log = null,
        IVideoEncoderFactory? encoders = null, SupportServices? support = null)
    {
        this.gateway = gateway; this.realtime = realtime; this.screen = screen; this.indicator = indicator; this.peers = peers; this.log = log ?? (_ => { });
        this.encoders = encoders; this.support = support;
    }

    /// <summary>Codecs que este computador pode produzir agora, na ordem de preferência para a política.</summary>
    IReadOnlyList<string> Codecs(LiveLimits lim)
    {
        if (encoders is null) return Array.Empty<string>();
        var list = new List<string>();
        if (lim.Codec != "vp8" && encoders.Support.H264 && !h264Broken) list.Add("h264");
        list.Add("vp8");
        return list;
    }

    public bool Busy { get { lock (gate) return currentId is not null; } }

    /// <summary>Aplica o que o sincronismo autorizou: sem permissão encerra; sessões pendentes são iniciadas.</summary>
    public void Reconcile(ScreenSync sync)
    {
        limits = sync.Limits; notice = sync.Notice;
        // Vale para as capturas agendadas e para a transmissão em andamento: a fonte atual segue até a nova entregar imagem.
        screen.Prefer(sync.Limits.Capture);
        if (!sync.LiveEnabled) { Stop("policy_disabled"); return; }
        foreach (var id in sync.PendingSessions) Start(id);
    }

    /// <summary>Pedido que chegou enquanto a sessão anterior ainda fechava (troca para suporte, nova tentativa, reconexão).</summary>
    Guid? next;

    public void Start(Guid sessionId)
    {
        lock (gate)
        {
            if (currentId == sessionId) return;
            // Uma transmissão por vez: o pedido novo espera a anterior terminar em vez de se perder até o próximo sincronismo.
            if (currentId is not null) { next = sessionId; return; }
            Begin(sessionId);
        }
    }

    /// <summary>Só chamar com <c>gate</c> adquirido.</summary>
    void Begin(Guid id)
    {
        currentId = id;
        current = new CancellationTokenSource();
        var token = current.Token; var lim = limits; var msg = notice;
        _ = Task.Run(() => RunAsync(id, lim, msg, token));
    }

    public void Stop(string reason, Guid? only = null)
    {
        CancellationTokenSource? cts;
        lock (gate)
        {
            // "Encerrar" sem alvo (pessoa no computador, política, suspensão) descarta também o que estiver esperando.
            if (only is null || only == next) next = null;
            if (currentId is null || (only is not null && only != currentId)) return;
            stopReason = reason; cts = current;
        }
        try { cts?.Cancel(); } catch (ObjectDisposedException) { }
    }

    string stopReason = "agent_stopped";

    /// <summary>Espera o encerramento (usado ao sair do aplicativo e nos testes).</summary>
    public async Task WaitIdleAsync(TimeSpan timeout)
    {
        var sw = Stopwatch.StartNew();
        while (Busy && sw.Elapsed < timeout) await Task.Delay(10).ConfigureAwait(false);
    }

    void Publish(LiveStatus status) { Status = status; StatusChanged?.Invoke(status); }

    static IReadOnlyList<IceServer> ParseIce(JsonObject? ice)
    {
        var result = new List<IceServer>();
        if (ice?["iceServers"] is not JsonArray array) return result;
        foreach (var item in array.OfType<JsonObject>())
        {
            var urls = new List<string>();
            if (item["urls"] is JsonArray list) urls.AddRange(list.Select(x => x?.GetValue<string>()).Where(x => !string.IsNullOrWhiteSpace(x))!);
            else if (item["urls"] is JsonValue single && single.TryGetValue<string>(out var one)) urls.Add(one);
            if (urls.Count > 0) result.Add(new IceServer(urls, item.Str("username"), item.Str("credential")));
        }
        return result;
    }

    async Task RunAsync(Guid id, LiveLimits lim, string defaultNotice, CancellationToken ct)
    {
        var reason = "ended";
        IRealtimeChannel? channel = null; IRtcPeer? peer = null;
        VideoPump? pump = null; SupportController? controller = null;
        using var consentCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var shown = false;
        var opened = false; var connected = false;
        try
        {
            var accept = await gateway.RpcAsync("workstation_live_accept_v1", new JsonObject { ["p_session_id"] = id.ToString() }, ct).ConfigureAwait(false);
            if (accept?["ok"] is not JsonValue ok || !ok.TryGetValue<bool>(out var accepted) || !accepted)
            {
                reason = "not_accepted"; log("live: sessão não aceita (" + accept.Str("reason") + ")");
                return;
            }
            var viewer = accept.Str("viewer") ?? "um gestor";
            var monitor = accept.Int("monitor") ?? 0;
            var noticeText = accept.Str("notice") ?? defaultNotice;
            var mode = accept.Str("mode") == "support" ? "support" : "view";
            var requested = SupportGrants.Parse(accept["grants"]);
            if (mode == "support" && support is null) { reason = "unsupported"; return; }
            lim = LiveLimitsParser.Parse(accept["settings"] as JsonObject, lim);
            screen.Prefer(lim.Capture);
            var quality = new AdaptiveQuality(lim, ControlMessages.ProfileOf(accept.Str("profile")));

            var ice = await gateway.FunctionAsync("workstation-live-ice", new JsonObject { ["sessionId"] = id.ToString() }, ct).ConfigureAwait(false);
            var servers = ParseIce(ice);
            var relayOnly = ice.Str("icePolicy") == "relay";

            var signals = Channel.CreateUnbounded<(string Event, JsonObject Payload)>();
            channel = await realtime.JoinAsync(accept.Str("topic") ?? ("wslive:" + id.ToString("D")), ct).ConfigureAwait(false);
            channel.Broadcast += (name, payload) => signals.Writer.TryWrite((name, payload));

            var pendingCandidates = new List<(string, string?, int?)>();
            var viewerMessages = new ConcurrentQueue<ControlMessages.Viewer>();
            var inflight = new Dictionary<uint, long>();
            var failed = false; string? pumpFailure = null; long connectedAt = -1;
            var clock = Stopwatch.StartNew();
            long lastReady = -10_000, answeredAt = 0, lastSend = -10_000, lastReport = 0, lastStats = -1000;
            uint frameId = 0; double ackMs = 0; var window = new Queue<(long At, int Bytes)>(); var fps = 0; var framesInWindow = new Queue<long>();
            var offered = false; long lastRx = 0; var encoderName = "jpeg"; var width = 0; var height = 0; var encodeMs = 0.0; var captureMs = 0.0;
            var monitors = screen.Monitors();
            var self = Process.GetCurrentProcess(); var cpuAt = self.TotalProcessorTime; long cpuClock = 0; var cpuPct = 0.0;
            var reportEvery = mode == "support" && ReportEvery > TimeSpan.FromSeconds(4) ? TimeSpan.FromSeconds(4) : ReportEvery;
            Task<bool>? consent = null; var streaming = false; var monitorSwitchPending = false;

            async Task SendSignal(string name, JsonObject payload) { try { await channel!.SendAsync(name, payload, ct).ConfigureAwait(false); } catch (Exception e) when (e is not OperationCanceledException) { log("live: sinal " + name + " falhou: " + e.Message); } }
            MonitorInfo? Current() => monitor >= 0 && monitor < monitors.Count ? monitors[monitor] : monitors.Count > 0 ? monitors[0] : null;
            void UseMonitor(int index)
            {
                monitor = Math.Clamp(index, 0, Math.Max(0, monitors.Count - 1));
                if (Current() is { } m) quality.SetSource(m.Width, m.Height);
            }
            PumpSettings Settings() { var t = quality.Current(); return new PumpSettings(monitor, t.Width, t.Fps, t.Kbps); }
            UseMonitor(monitor);

            void StartStreaming()
            {
                streaming = true; lastRx = clock.ElapsedMilliseconds;
                if (peer!.VideoCodec is not { } codec || encoders is null) return;
                encoderName = codec;
                pump = new VideoPump(screen, peer, encoders, codec, lim.HardwareAcceleration, Settings(), log);
                pump.Failed += why => pumpFailure = why;
                pump.Start();
            }
            // Só com quadros regulares o jitter indica rede ruim; tela parada ou mudando aos poucos envia em ritmo irregular.
            bool Steady() => pump is null || pump.Metrics().Fps >= Math.Max(2, quality.Current().Fps / 2);
            void SendHello() => peer!.SendText(ControlMessages.Hello(monitors.Count, monitor, noticeText, peer.VideoCodec ?? "jpeg", mode, controller?.Effective, monitors));

            while (!ct.IsCancellationRequested)
            {
                while (signals.Reader.TryRead(out var signal))
                {
                    if (signal.Event == "offer" && !offered && signal.Payload.Str("sdp") is { Length: > 0 and < 100_000 } sdp)
                    {
                        offered = true;
                        peer = peers.Create();
                        peer.LocalCandidate += (candidate, mid, index) => _ = SendSignal("ice", new JsonObject { ["candidate"] = candidate, ["sdpMid"] = mid, ["sdpMLineIndex"] = index });
                        peer.StateChanged += state => { if (state == "connected") connected = true; if (state is "failed" or "closed") failed = true; };
                        peer.ChannelOpened += () => opened = true;
                        // Comandos de suporte são tratados na chegada (menor atraso); o resto entra na fila do laço.
                        peer.TextMessage += text =>
                        {
                            if (ControlMessages.ParseViewer(text) is not { } m) return;
                            if (m.Type is "in" or "clip" or "file") controller?.Handle(m); else viewerMessages.Enqueue(m);
                        };
                        peer.BinaryMessage += data => controller?.HandleBinary(data);
                        var answer = await peer.AnswerAsync(sdp, servers, relayOnly, Codecs(lim), ct).ConfigureAwait(false);
                        answeredAt = clock.ElapsedMilliseconds;
                        await SendSignal("answer", new JsonObject { ["sdp"] = answer }).ConfigureAwait(false);
                        foreach (var (c, mid, idx) in pendingCandidates) peer.AddRemoteCandidate(c, mid, idx);
                        pendingCandidates.Clear();
                    }
                    else if (signal.Event == "ice" && signal.Payload.Str("candidate") is { Length: > 0 and < 2000 } cand)
                    {
                        if (peer is null) { if (pendingCandidates.Count < 64) pendingCandidates.Add((cand, signal.Payload.Str("sdpMid"), signal.Payload.Int("sdpMLineIndex"))); }
                        else peer.AddRemoteCandidate(cand, signal.Payload.Str("sdpMid"), signal.Payload.Int("sdpMLineIndex"));
                    }
                    else if (signal.Event == "bye") { reason = "viewer_closed"; goto finished; }
                }

                var now = clock.ElapsedMilliseconds;
                if (!offered)
                {
                    if (now - lastReady >= 2000) { lastReady = now; await SendSignal("device_ready", new JsonObject()).ConfigureAwait(false); }
                    if (now > NoOfferTimeout.TotalMilliseconds) { reason = "no_offer"; goto finished; }
                }
                else
                {
                    if (failed) { reason = "connection_failed"; goto finished; }
                    if (!connected && now - answeredAt > ConnectTimeout.TotalMilliseconds) { reason = "connect_timeout"; goto finished; }
                    if (connected && connectedAt < 0) connectedAt = now;
                    if (connected && !opened && now - connectedAt > ChannelTimeout.TotalMilliseconds) { reason = "channel_timeout"; goto finished; }
                }

                while (viewerMessages.TryDequeue(out var message))
                {
                    switch (message.Type)
                    {
                        case "ack":
                            if (inflight.Remove(message.FrameId, out var sentAt)) { var latency = now - sentAt; ackMs = ackMs == 0 ? latency : ackMs * 0.7 + latency * 0.3; quality.Observe(latency, KbpsOf(window, now)); }
                            break;
                        case "rx": lastRx = now; quality.ObserveVideo(message.Loss, message.JitterMs, message.RttMs, Steady()); break;
                        case "profile": quality.SetProfile(ControlMessages.ProfileOf(message.Profile)); break;
                        case "tune": quality.Request(message.Fps, message.Width, message.Profile is null ? null : ControlMessages.ProfileOf(message.Profile)); break;
                        case "monitor":
                            if (!streaming || message.Monitor is not int requestedMonitor) break;
                            if (requestedMonitor < 0 || requestedMonitor >= monitors.Count) { SendHello(); break; }
                            if (requestedMonitor == monitor && !monitorSwitchPending) { SendHello(); break; }
                            UseMonitor(requestedMonitor);
                            monitorSwitchPending = true;
                            lastSend = -10_000; // JPEG precisa enviar o primeiro quadro, mesmo se a tela estiver parada.
                            pump?.Update(Settings());
                            pump?.RequestKeyFrame();
                            break;
                        case "bye": reason = "viewer_closed"; goto finished;
                    }
                }

                if (opened && peer is not null)
                {
                    if (!shown)
                    {
                        shown = true;
                        encoderName = peer.VideoCodec ?? "jpeg"; lastRx = now;
                        if (mode == "support")
                        {
                            controller = new SupportController(support!, AuditAsync(id, ct), peer.SendText, bytes => peer.SendBinary(bytes), () => peer.BufferedBytes, () => Current(), log);
                            SendHello();
                            peer.SendText(ControlMessages.Consent("waiting"));
                            consent = support!.Consent.AskAsync(viewer, requested, ConsentTimeout, consentCts.Token);
                            Publish(new LiveStatus(true, viewer, null, 0, 0, 0, 0, "awaiting_consent", null, mode));
                        }
                        else
                        {
                            indicator.Show(viewer, noticeText, lim.Notice);
                            Publish(new LiveStatus(true, viewer, null, 0, 0, 0, 0, null, null, mode));
                            SendHello();
                            StartStreaming();
                        }
                    }

                    // Suporte: nada de imagem nem comandos até a pessoa no computador aceitar.
                    if (consent is { IsCompleted: true })
                    {
                        var granted = consent.Status == TaskStatus.RanToCompletion && consent.Result;
                        consent = null;
                        var result = await gateway.RpcAsync("workstation_remote_consent_v1", new JsonObject { ["p_session_id"] = id.ToString(), ["p_granted"] = granted }, ct).ConfigureAwait(false);
                        var recorded = result?["ok"] is JsonValue r && r.TryGetValue<bool>(out var value) && value;
                        if (!granted || !recorded) { peer.SendText(ControlMessages.Consent("denied")); reason = granted ? "consent_rejected" : "consent_denied"; goto finished; }
                        controller!.Grant(SupportGrants.Parse(result!["grants"]));
                        // Com controle remoto há sempre uma indicação com botão para encerrar, qualquer que seja o modo de aviso.
                        indicator.Show(viewer, noticeText, lim.Notice == NoticeMode.Full ? NoticeMode.Full : NoticeMode.Discreet, true);
                        peer.SendText(ControlMessages.Consent("granted"));
                        peer.SendText(ControlMessages.Grants(controller.Effective));
                        StartStreaming();
                    }

                    if (pumpFailure is { } failure) { if (peer.VideoCodec == "h264") h264Broken = true; reason = failure; goto finished; }

                    var target = quality.Current();
                    var due = lastSend + (long)(1000.0 / target.Fps);
                    if (pump is not null)
                    {
                        // Vídeo real (trilha WebRTC): o visualizador informa perda/jitter a cada ~2 s; sem esses relatórios a transmissão é encerrada.
                        pump.Update(Settings());
                        if (monitorSwitchPending && pump.HasSentCurrentMonitor) { monitorSwitchPending = false; SendHello(); }
                        if (now - lastRx > StallTimeout.TotalMilliseconds) { reason = "stalled"; goto finished; }
                    }
                    else if (streaming && now >= due && inflight.Count < 2 && peer.BufferedBytes < 256 * 1024)
                    {
                        var frame = await Task.Run(() => screen.Capture(monitor, target.Width, target.Quality), ct).ConfigureAwait(false);
                        now = clock.ElapsedMilliseconds;
                        if (frame is not null && (frame.Changed || now - lastSend >= 2000))
                        {
                            frameId++;
                            foreach (var chunk in FrameProtocol.Split(frameId, frame.Jpeg, frame.Width, frame.Height)) peer.SendBinary(chunk);
                            inflight[frameId] = now; lastSend = now; width = frame.Width; height = frame.Height;
                            if (monitorSwitchPending) { monitorSwitchPending = false; SendHello(); }
                            window.Enqueue((now, frame.Jpeg.Length)); framesInWindow.Enqueue(now);
                            while (window.Count > 0 && now - window.Peek().At > 4000) window.Dequeue();
                            while (framesInWindow.Count > 0 && now - framesInWindow.Peek() > 4000) framesInWindow.Dequeue();
                            fps = (int)Math.Round(framesInWindow.Count / 4.0);
                            if (inflight.Count > 0 && inflight.Values.Min() < now - StallTimeout.TotalMilliseconds) { reason = "stalled"; goto finished; }
                        }
                        else lastSend = Math.Max(lastSend, now - (long)(1000.0 / target.Fps) + 250);
                    }
                    else if (inflight.Count > 0 && inflight.Values.Min() < now - StallTimeout.TotalMilliseconds) { reason = "stalled"; goto finished; }

                    controller?.Trim();

                    if (now - lastStats >= 1000 && streaming)
                    {
                        lastStats = now;
                        // Monitores conectados, removidos ou com resolução alterada durante a sessão.
                        var seen = screen.Monitors();
                        if (!seen.SequenceEqual(monitors)) { monitors = seen; UseMonitor(monitor); pump?.Update(Settings()); pump?.RequestKeyFrame(); if (!monitorSwitchPending) SendHello(); }
                        var cpuNow = self.TotalProcessorTime;
                        if (now > cpuClock) cpuPct = Math.Clamp((cpuNow - cpuAt).TotalMilliseconds / (now - cpuClock) / Environment.ProcessorCount * 100, 0, 100);
                        cpuAt = cpuNow; cpuClock = now;
                        var st = peer.Stats();
                        var rtt = st.RttMs > 0 ? st.RttMs : ackMs;
                        double kbps;
                        if (pump is not null)
                        {
                            var m = pump.Metrics(); var t = quality.Current();
                            fps = m.Fps; kbps = m.Kbps; width = m.Width; height = m.Height; encodeMs = m.EncodeMs; captureMs = m.CaptureMs;
                            if (m.Encoder.Length > 0) encoderName = m.Encoder;
                            self.Refresh();
                            peer.SendText(ControlMessages.VideoStats(rtt, st.Path, cpuPct, self.WorkingSet64 / 1048576, m, t.Fps, t.Kbps, peer.VideoCodec!, quality.Level, screen.State(monitor)));
                        }
                        else
                        {
                            kbps = KbpsOf(window, now);
                            peer.SendText(ControlMessages.Stats(rtt, kbps, fps, width, st.Path, cpuPct, screen.State(monitor)));
                        }
                        Publish(new LiveStatus(true, viewer, st.Path, rtt, fps, (int)kbps, width, null, encoderName, mode));
                    }
                }

                if (now - lastReport >= reportEvery.TotalMilliseconds)
                {
                    lastReport = now;
                    var st = peer?.Stats();
                    var stats = new JsonObject { ["by"] = "device" };
                    if (st is not null)
                    {
                        stats["path"] = st.Path; stats["rtt_ms"] = (int)st.RttMs; stats["ice_state"] = st.IceState.ToLowerInvariant();
                        if (st.LocalType is not null) stats["local_type"] = st.LocalType; if (st.RemoteType is not null) stats["remote_type"] = st.RemoteType;
                        stats["fps"] = fps; stats["kbps"] = pump?.Metrics().Kbps ?? (int)KbpsOf(window, now); stats["encoder"] = encoderName;
                        stats["width"] = width; stats["height"] = height; stats["target_fps"] = quality.Current().Fps;
                        if (streaming)
                        {
                            var capture = screen.State(monitor);
                            stats["capture_requested"] = capture.Requested;
                            if (capture.Effective is not null) stats["capture"] = capture.Effective;
                            if (capture.Reason is not null) stats["capture_note"] = ControlMessages.Note(capture.Reason);
                        }
                        stats["encode_ms"] = (int)encodeMs; stats["capture_ms"] = (int)captureMs; stats["cpu_pct"] = (int)cpuPct;
                    }
                    var result = await gateway.RpcAsync("workstation_live_report_v1", new JsonObject { ["p_session_id"] = id.ToString(), ["p_stats"] = stats }, ct).ConfigureAwait(false);
                    // A política atual volta a cada relatório: trocar o mecanismo no CRM vale em segundos, sem reabrir a transmissão.
                    if (result.Str("capture") is { } preferred) screen.Prefer(preferred);
                    var status = result.Str("status");
                    if (status is not null && status != "active" && !(status == "requested" && !connected)) { reason = "server_" + status; goto finished; }
                    if (controller is not null && result?["grants"] is JsonObject g && controller.Refresh(SupportGrants.Parse(g))) peer?.SendText(ControlMessages.Grants(controller.Effective));
                }
                await Task.Delay(Tick, ct).ConfigureAwait(false);
            }
        finished:;
        }
        catch (OperationCanceledException) { reason = stopReason; }
        catch (Exception e)
        {
            reason = e is DeviceAuthException ? "not_authorized" : "error";
            log("live: " + e.GetType().Name + " " + e.Message);
        }
        finally
        {
            if (ct.IsCancellationRequested) reason = stopReason;
            log($"live: sessão encerrada ({reason}); conexão {(connected ? "estabelecida" : "não estabelecida")}, canal de dados {(opened ? "aberto" : "não aberto")}");
            // O controle remoto é cortado antes de qualquer outra coisa.
            controller?.Dispose();
            consentCts.Cancel();
            pump?.Dispose();
            indicator.Hide();
            try { screen.Release(); } catch (Exception) { }
            Publish(new LiveStatus(false, null, null, 0, 0, 0, 0, reason));
            if (peer is not null)
            {
                try { peer.SendText(ControlMessages.Bye(reason)); } catch (Exception) { }
                try { await peer.DisposeAsync().ConfigureAwait(false); } catch (Exception) { }
            }
            if (channel is not null)
            {
                try { using var last = new CancellationTokenSource(TimeSpan.FromSeconds(2)); await channel.SendAsync("bye", new JsonObject { ["reason"] = reason }, last.Token).ConfigureAwait(false); } catch (Exception) { }
                try { await channel.DisposeAsync().ConfigureAwait(false); } catch (Exception) { }
            }
            try
            {
                using var end = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await gateway.RpcAsync("workstation_live_end_v1", new JsonObject { ["p_session_id"] = id.ToString(), ["p_reason"] = reason }, end.Token).ConfigureAwait(false);
            }
            catch (Exception) { /* o servidor encerra pela varredura se não conseguirmos avisar */ }
            lock (gate)
            {
                current?.Dispose(); current = null; currentId = null; stopReason = "agent_stopped";
                if (next is { } queued) { next = null; Begin(queued); }
            }
            Ended?.Invoke();
        }
    }

    /// <summary>Uma sessão terminou: o agente pode buscar um pedido que chegou enquanto estava ocupado.</summary>
    public event Action? Ended;

    /// <summary>Registro da transferência ANTES de acontecer: sem resposta positiva, não transfere.</summary>
    Func<string, long, Task<bool>> AuditAsync(Guid id, CancellationToken ct) => async (kind, bytes) =>
    {
        try
        {
            var result = await gateway.RpcAsync("workstation_remote_event_v1", new JsonObject { ["p_session_id"] = id.ToString(), ["p_kind"] = kind, ["p_bytes"] = bytes }, ct).ConfigureAwait(false);
            return result is JsonValue v && v.TryGetValue<bool>(out var ok) && ok;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or OperationCanceledException or DeviceAuthException) { log("suporte: auditoria indisponível"); return false; }
    };

    static double KbpsOf(Queue<(long At, int Bytes)> window, long now)
    {
        var bytes = window.Where(x => now - x.At <= 4000).Sum(x => (long)x.Bytes);
        return bytes * 8.0 / 1000.0 / 4.0;
    }
}
