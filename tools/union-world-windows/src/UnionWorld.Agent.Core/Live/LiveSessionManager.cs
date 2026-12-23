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
    readonly Action<string> log;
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
    public TimeSpan StallTimeout { get; init; } = TimeSpan.FromSeconds(15);
    public TimeSpan ReportEvery { get; init; } = TimeSpan.FromSeconds(5);

    public LiveSessionManager(IDeviceGateway gateway, IRealtimeConnection realtime, IScreenCapture screen, ISharingIndicator indicator, IRtcPeerFactory peers, Action<string>? log = null)
    {
        this.gateway = gateway; this.realtime = realtime; this.screen = screen; this.indicator = indicator; this.peers = peers; this.log = log ?? (_ => { });
    }

    public bool Busy { get { lock (gate) return currentId is not null; } }

    /// <summary>Aplica o que o sincronismo autorizou: sem permissão encerra; sessões pendentes são iniciadas.</summary>
    public void Reconcile(ScreenSync sync)
    {
        limits = sync.Limits; notice = sync.Notice;
        if (!sync.LiveEnabled) { Stop("policy_disabled"); return; }
        foreach (var id in sync.PendingSessions) Start(id);
    }

    public void Start(Guid sessionId)
    {
        lock (gate)
        {
            if (currentId is not null) return; // uma transmissão por vez; o banco também garante uma sessão aberta por estação
            currentId = sessionId;
            current = new CancellationTokenSource();
            var token = current.Token; var id = sessionId; var lim = limits; var msg = notice;
            _ = Task.Run(() => RunAsync(id, lim, msg, token));
        }
    }

    public void Stop(string reason, Guid? only = null)
    {
        CancellationTokenSource? cts;
        lock (gate)
        {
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
        var shown = false;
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
            if (accept?["settings"] is JsonObject s)
                lim = new LiveLimits(Math.Clamp(s.Int("max_fps") ?? lim.MaxFps, 1, 15), Math.Clamp(s.Int("max_width") ?? lim.MaxWidth, 320, 1920),
                    Math.Clamp(s.Int("quality") ?? lim.Quality, 25, 90), Math.Clamp(s.Int("max_kbps") ?? lim.MaxKbps, 100, 6000));
            var quality = new AdaptiveQuality(lim, accept.Str("profile") switch { "thumb" => LiveProfile.Thumb, "full" => LiveProfile.Full, _ => LiveProfile.Normal });

            var ice = await gateway.FunctionAsync("workstation-live-ice", new JsonObject { ["sessionId"] = id.ToString() }, ct).ConfigureAwait(false);
            var servers = ParseIce(ice);
            var relayOnly = ice.Str("icePolicy") == "relay";

            var signals = Channel.CreateUnbounded<(string Event, JsonObject Payload)>();
            channel = await realtime.JoinAsync(accept.Str("topic") ?? ("wslive:" + id.ToString("D")), ct).ConfigureAwait(false);
            channel.Broadcast += (name, payload) => signals.Writer.TryWrite((name, payload));

            var pendingCandidates = new List<(string, string?, int?)>();
            var viewerMessages = new ConcurrentQueue<ControlMessages.Viewer>();
            var inflight = new Dictionary<uint, long>();
            var opened = false; var connected = false; var failed = false;
            var clock = Stopwatch.StartNew();
            long lastReady = -10_000, answeredAt = 0, lastSend = -10_000, lastReport = 0, lastStats = -1000;
            uint frameId = 0; double ackMs = 0; var window = new Queue<(long At, int Bytes)>(); var fps = 0; var framesInWindow = new Queue<long>();
            var offered = false; long lastRx = 0; var encoderName = "jpeg";

            async Task SendSignal(string name, JsonObject payload) { try { await channel!.SendAsync(name, payload, ct).ConfigureAwait(false); } catch (Exception e) when (e is not OperationCanceledException) { log("live: sinal " + name + " falhou: " + e.Message); } }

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
                        peer.TextMessage += text => { if (ControlMessages.ParseViewer(text) is { } m) viewerMessages.Enqueue(m); };
                        var answer = await peer.AnswerAsync(sdp, servers, relayOnly, ct).ConfigureAwait(false);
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
                }

                while (viewerMessages.TryDequeue(out var message))
                {
                    switch (message.Type)
                    {
                        case "ack":
                            if (inflight.Remove(message.FrameId, out var sentAt)) { var latency = now - sentAt; ackMs = ackMs == 0 ? latency : ackMs * 0.7 + latency * 0.3; quality.Observe(latency, KbpsOf(window, now)); }
                            break;
                        case "rx": lastRx = now; quality.ObserveVideo(message.Loss, message.JitterMs, message.RttMs); break;
                        case "profile": quality.SetProfile(message.Profile switch { "thumb" => LiveProfile.Thumb, "full" => LiveProfile.Full, _ => LiveProfile.Normal }); break;
                        case "monitor": monitor = Math.Clamp(message.Monitor ?? 0, 0, Math.Max(0, screen.Monitors().Count - 1)); break;
                        case "bye": reason = "viewer_closed"; goto finished;
                    }
                }

                if (opened && peer is not null)
                {
                    if (!shown)
                    {
                        shown = true;
                        indicator.Show(viewer, noticeText);
                        Publish(new LiveStatus(true, viewer, null, 0, 0, 0, 0, null));
                        encoderName = peer.VideoCodec ?? "jpeg"; lastRx = now;
                        peer.SendText(ControlMessages.Hello(screen.Monitors().Count, monitor, noticeText, encoderName));
                    }
                    var target = quality.Current();
                    var due = lastSend + (long)(1000.0 / target.Fps);
                    if (peer.VideoCodec is not null)
                    {
                        // Vídeo real (trilha WebRTC): o visualizador informa perda/jitter a cada ~2 s; sem esses relatórios a transmissão é encerrada.
                        if (now >= due)
                        {
                            var raw = await Task.Run(() => screen.CaptureRaw(monitor, target.Width), ct).ConfigureAwait(false);
                            now = clock.ElapsedMilliseconds;
                            if (raw is not null && (raw.Changed || now - lastSend >= 1000))
                            {
                                var sent = await Task.Run(() => peer.SendVideo(raw, target.Kbps, target.Fps), ct).ConfigureAwait(false);
                                now = clock.ElapsedMilliseconds; lastSend = now;
                                if (sent > 0)
                                {
                                    window.Enqueue((now, sent)); framesInWindow.Enqueue(now);
                                    while (window.Count > 0 && now - window.Peek().At > 4000) window.Dequeue();
                                    while (framesInWindow.Count > 0 && now - framesInWindow.Peek() > 4000) framesInWindow.Dequeue();
                                    fps = (int)Math.Round(framesInWindow.Count / 4.0);
                                }
                            }
                            else lastSend = Math.Max(lastSend, now - (long)(1000.0 / target.Fps) + 250);
                        }
                        if (now - lastRx > StallTimeout.TotalMilliseconds) { reason = "stalled"; goto finished; }
                    }
                    else if (now >= due && inflight.Count < 2 && peer.BufferedBytes < 256 * 1024)
                    {
                        var frame = await Task.Run(() => screen.Capture(monitor, target.Width, target.Quality), ct).ConfigureAwait(false);
                        now = clock.ElapsedMilliseconds;
                        if (frame is not null && (frame.Changed || now - lastSend >= 2000))
                        {
                            frameId++;
                            foreach (var chunk in FrameProtocol.Split(frameId, frame.Jpeg, frame.Width, frame.Height)) peer.SendBinary(chunk);
                            inflight[frameId] = now; lastSend = now;
                            window.Enqueue((now, frame.Jpeg.Length)); framesInWindow.Enqueue(now);
                            while (window.Count > 0 && now - window.Peek().At > 4000) window.Dequeue();
                            while (framesInWindow.Count > 0 && now - framesInWindow.Peek() > 4000) framesInWindow.Dequeue();
                            fps = (int)Math.Round(framesInWindow.Count / 4.0);
                            if (inflight.Count > 0 && inflight.Values.Min() < now - StallTimeout.TotalMilliseconds) { reason = "stalled"; goto finished; }
                        }
                        else lastSend = Math.Max(lastSend, now - (long)(1000.0 / target.Fps) + 250);
                    }
                    else if (inflight.Count > 0 && inflight.Values.Min() < now - StallTimeout.TotalMilliseconds) { reason = "stalled"; goto finished; }

                    if (now - lastStats >= 1000)
                    {
                        lastStats = now;
                        var st = peer.Stats();
                        var kbps = KbpsOf(window, now);
                        peer.SendText(ControlMessages.Stats(st.RttMs > 0 ? st.RttMs : ackMs, kbps, fps, target.Width, st.Path, 0));
                        Publish(new LiveStatus(true, viewer, st.Path, st.RttMs > 0 ? st.RttMs : ackMs, fps, (int)kbps, target.Width, null, encoderName));
                    }
                }

                if (now - lastReport >= ReportEvery.TotalMilliseconds)
                {
                    lastReport = now;
                    var st = peer?.Stats();
                    var stats = new JsonObject { ["by"] = "device" };
                    if (st is not null)
                    {
                        stats["path"] = st.Path; stats["rtt_ms"] = (int)st.RttMs; stats["ice_state"] = st.IceState.ToLowerInvariant();
                        if (st.LocalType is not null) stats["local_type"] = st.LocalType; if (st.RemoteType is not null) stats["remote_type"] = st.RemoteType;
                        stats["fps"] = fps; stats["kbps"] = (int)KbpsOf(window, now); stats["encoder"] = encoderName;
                    }
                    var result = await gateway.RpcAsync("workstation_live_report_v1", new JsonObject { ["p_session_id"] = id.ToString(), ["p_stats"] = stats }, ct).ConfigureAwait(false);
                    var status = result.Str("status");
                    if (status is not null && status != "active" && !(status == "requested" && !connected)) { reason = "server_" + status; goto finished; }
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
            indicator.Hide();
            try { screen.Release(); } catch (Exception) { }
            Publish(new LiveStatus(false, null, null, 0, 0, 0, 0, reason));
            if (peer is not null) { try { await peer.DisposeAsync().ConfigureAwait(false); } catch (Exception) { } }
            if (channel is not null) { try { await channel.DisposeAsync().ConfigureAwait(false); } catch (Exception) { } }
            try
            {
                using var end = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await gateway.RpcAsync("workstation_live_end_v1", new JsonObject { ["p_session_id"] = id.ToString(), ["p_reason"] = reason }, end.Token).ConfigureAwait(false);
            }
            catch (Exception) { /* o servidor encerra pela varredura se não conseguirmos avisar */ }
            lock (gate) { current?.Dispose(); current = null; currentId = null; stopReason = "agent_stopped"; }
        }
    }

    static double KbpsOf(Queue<(long At, int Bytes)> window, long now)
    {
        var bytes = window.Where(x => now - x.At <= 4000).Sum(x => (long)x.Bytes);
        return bytes * 8.0 / 1000.0 / 4.0;
    }
}
