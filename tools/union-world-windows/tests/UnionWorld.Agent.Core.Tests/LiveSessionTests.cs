using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

sealed class FakeGateway : IDeviceGateway
{
    public ConcurrentQueue<string> Calls { get; } = new();
    public ConcurrentDictionary<string, JsonObject> LastArgs { get; } = new();
    public Func<string, JsonObject, JsonNode?> Rpc { get; set; } = (_, _) => null;
    public Task<string> AccessTokenAsync(CancellationToken ct) => Task.FromResult("token");
    public Task<JsonNode?> RpcAsync(string function, JsonObject args, CancellationToken ct)
    { Calls.Enqueue(function); LastArgs[function] = args; return Task.FromResult(Rpc(function, args)); }
    public Task<JsonObject?> FunctionAsync(string name, JsonObject body, CancellationToken ct)
    {
        Calls.Enqueue("fn:" + name);
        return Task.FromResult<JsonObject?>(JsonNode.Parse("""{"iceServers":[{"urls":"stun:stun.example.com:3478"},{"urls":["turn:turn.example.com:3478"],"username":"1:abc","credential":"c"}],"icePolicy":"all"}""") as JsonObject);
    }
    public ConcurrentQueue<(int Size, string Meta)> Uploads { get; } = new();
    public Func<JsonObject?> UploadResult { get; set; } = () => JsonNode.Parse("""{"ok":true}""") as JsonObject;
    public Task<JsonObject?> UploadCaptureAsync(ReadOnlyMemory<byte> jpeg, JsonObject meta, CancellationToken ct)
    { Uploads.Enqueue((jpeg.Length, meta.ToJsonString())); return Task.FromResult(UploadResult()); }
}

sealed class FakeChannel : IRealtimeChannel
{
    public string Topic { get; init; } = "";
    public event Action<string, JsonObject>? Broadcast;
    public ConcurrentQueue<(string Event, JsonObject Payload)> Sent { get; } = new();
    public Task SendAsync(string eventName, JsonObject payload, CancellationToken ct) { Sent.Enqueue((eventName, payload)); return Task.CompletedTask; }
    public void Raise(string name, JsonObject payload) => Broadcast?.Invoke(name, payload);
    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}

sealed class FakeRealtime : IRealtimeConnection
{
    public bool Connected => true;
    public ConcurrentDictionary<string, FakeChannel> Channels { get; } = new();
    public Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct) => Task.FromResult<IRealtimeChannel>(Channels.GetOrAdd(topic, t => new FakeChannel { Topic = t }));
}

sealed class FakeScreen : IScreenCapture
{
    public int Captures, RawCaptures, Released;
    public string Backend => "fake";
    public ConcurrentQueue<string> Preferred { get; } = new();
    public void Prefer(string mechanism) => Preferred.Enqueue(mechanism);
    public RawFrame? CaptureRaw(int monitorIndex, int maxWidth)
    {
        Interlocked.Increment(ref RawCaptures);
        return new RawFrame(new byte[16 * 8 * 4], 16, 8, true);
    }
    public void Release() => Interlocked.Increment(ref Released);
    public List<MonitorInfo> Displays = new() { new MonitorInfo(0, "A", 1920, 1080, true), new MonitorInfo(1, "B", 1280, 720, false) };
    public IReadOnlyList<MonitorInfo> Monitors() => Displays.ToList();
    public bool Changing = true;
    public ConcurrentQueue<(int Monitor, int Width)> Asked { get; } = new();
    public bool CaptureInto(int monitorIndex, int maxWidth, VideoFrame target, out bool changed)
    {
        Interlocked.Increment(ref RawCaptures);
        Asked.Enqueue((monitorIndex, maxWidth));
        target.Ensure(16, 8, target.Layout);
        changed = Changing;
        return true;
    }
    public ScreenFrame? Capture(int monitorIndex, int maxWidth, int quality)
    {
        Interlocked.Increment(ref Captures);
        var jpeg = new byte[40_000]; jpeg[0] = 0xff; jpeg[1] = 0xd8; jpeg[^2] = 0xff; jpeg[^1] = 0xd9; jpeg[100] = (byte)Captures;
        return new ScreenFrame(jpeg, Math.Min(maxWidth, 960), 540, true);
    }
}

sealed class FakeIndicator : ISharingIndicator
{
    public int Shown, Hidden; public string? Viewer, Notice; public NoticeMode Mode; public bool Control;
    public void Show(string viewer, string notice, NoticeMode mode = NoticeMode.Full, bool remoteControl = false) { Shown++; Viewer = viewer; Notice = notice; Mode = mode; Control = remoteControl; }
    public void Hide() => Hidden++;
}

sealed class FakePeer : IRtcPeer
{
    public event Action<string, string?, int?>? LocalCandidate;
    public event Action<string>? StateChanged;
    public event Action<ReadOnlyMemory<byte>>? BinaryMessage;
    public event Action<string>? TextMessage;
    public event Action? ChannelOpened;
    public ConcurrentQueue<byte[]> Binary { get; } = new();
    public ConcurrentQueue<string> Text { get; } = new();
    public bool Disposed; public bool OpensChannel = true; public string? Offer; public int Candidates; public bool AutoAck = true;
    public long BufferedBytes => 0;
    public string? VideoCodec { get; set; }
    public ConcurrentQueue<TimeSpan> Video { get; } = new();
    public int SendSample(ReadOnlyMemory<byte> sample, TimeSpan duration) { Video.Enqueue(duration); return sample.Length; }
    public IReadOnlyList<string> Codecs = Array.Empty<string>();
    public void Binaries(byte[] data) => BinaryMessage?.Invoke(data);
    public Task<string> AnswerAsync(string offerSdp, IReadOnlyList<IceServer> servers, bool relayOnly, IReadOnlyList<string> codecs, CancellationToken ct)
    {
        Offer = offerSdp; Servers = servers; Codecs = codecs;
        LocalCandidate?.Invoke("candidate:1 1 udp 1 10.0.0.1 5000 typ host", "0", 0);
        var opens = OpensChannel;
        Task.Run(() => { StateChanged?.Invoke("connected"); if (opens) ChannelOpened?.Invoke(); });
        return Task.FromResult("v=0 answer");
    }
    public IReadOnlyList<IceServer> Servers = Array.Empty<IceServer>();
    public void AddRemoteCandidate(string candidate, string? sdpMid, int? sdpMLineIndex) => Candidates++;
    public void SendBinary(ReadOnlyMemory<byte> data)
    {
        Binary.Enqueue(data.ToArray());
        if (AutoAck && FrameProtocol.TryParse(data, out var chunk) && chunk.Index == chunk.Count - 1)
            Task.Run(() => TextMessage?.Invoke("{\"t\":\"ack\",\"id\":" + chunk.FrameId + "}"));
    }
    public void SendText(string text) => Text.Enqueue(text);
    public PeerStats Stats() => new("relay", "host", "relay", 35, "Connected");
    public void Viewer(string json) => TextMessage?.Invoke(json);
    public void Fail() => StateChanged?.Invoke("failed");
    public ValueTask DisposeAsync() { Disposed = true; return ValueTask.CompletedTask; }
}

sealed class FakePeers : IRtcPeerFactory
{
    public FakePeer? Last;
    public bool Video;
    public string Codec = "vp8";
    public IRtcPeer Create() => Last = new FakePeer { VideoCodec = Video ? Codec : null };
}

sealed class FakeEncoder(string codec, FakeEncoders owner) : IVideoEncoder
{
    public string Codec => codec;
    public string Name => codec == "h264" ? "h264 sw" : "vp8";
    public bool Hardware => false;
    public ReadOnlyMemory<byte> Encode(VideoFrame frame, int kbps, int fps, bool keyFrame)
    {
        if (owner.Fail) throw new InvalidOperationException("codificador quebrado");
        owner.Encoded.Enqueue((codec, kbps, fps));
        return new byte[1200];
    }
    public void Dispose() => Interlocked.Increment(ref owner.Disposed);
}

sealed class FakeEncoders : IVideoEncoderFactory
{
    public VideoSupport Support { get; set; } = VideoSupport.Vp8Only;
    public bool Fail; public int Disposed;
    public ConcurrentQueue<(string Codec, int Kbps, int Fps)> Encoded { get; } = new();
    public FrameLayout LayoutFor(string codec) => codec == "h264" ? FrameLayout.Nv12 : FrameLayout.I420;
    public IVideoEncoder Create(string codec, bool allowHardware, int width, int height, int fps, int kbps) => new FakeEncoder(codec, this);
}

public class LiveSessionTests
{
    [Fact]
    public async Task Mecanismo_trocado_no_crm_vale_na_transmissao_aberta()
    {
        var rig = new Rig();
        await rig.ConnectAsync();
        rig.ReportCapture = "gdi";
        await Until(() => rig.Screen.Preferred.Contains("gdi"));
        Assert.True(rig.Manager.Busy);
        // O sincronismo periódico também aplica sem esperar a sessão terminar.
        rig.Manager.Reconcile(ScreenSync.Off with { LiveEnabled = true, Limits = LiveLimits.Default with { Capture = "dxgi" } });
        Assert.Contains("dxgi", rig.Screen.Preferred);
        Assert.True(rig.Manager.Busy);
        rig.Manager.Stop("test");
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
    }

    static readonly Guid Session = Guid.Parse("11111111-2222-3333-4444-555555555555");

    sealed class Rig
    {
        public FakeGateway Gateway = new();
        public FakeRealtime Realtime = new();
        public FakeScreen Screen = new();
        public FakeIndicator Indicator = new();
        public FakePeers Peers = new();
        public FakeEncoders Encoders = new();
        public string ReportStatus = "active";
        public string? ReportCapture;
        public LiveSessionManager Manager;
        public Rig(bool accept = true)
        {
            Gateway.Rpc = (fn, _) => fn switch
            {
                "workstation_live_accept_v1" => JsonNode.Parse(accept
                    ? """{"ok":true,"topic":"wslive:SESSION","monitor":1,"profile":"normal","viewer":"Ana Gestora","notice":"Tela visível à empresa.","settings":{"max_fps":8,"max_width":1280,"quality":60,"max_kbps":2000}}""".Replace("SESSION", Session.ToString())
                    : """{"ok":false,"reason":"policy_denied"}"""),
                "workstation_live_report_v1" => new JsonObject { ["status"] = ReportStatus, ["capture"] = ReportCapture },
                _ => null,
            };
            Manager = new LiveSessionManager(Gateway, Realtime, Screen, Indicator, Peers, null, Encoders) { ReportEvery = TimeSpan.FromMilliseconds(80) };
        }
        public FakeChannel Channel => Realtime.Channels[$"wslive:{Session}"];
        public async Task<FakePeer> ConnectAsync()
        {
            Manager.Start(Session);
            await Until(() => Realtime.Channels.ContainsKey($"wslive:{Session}"));
            Channel.Raise("ice", new JsonObject { ["candidate"] = "candidate:9 1 udp 1 1.1.1.1 1 typ host", ["sdpMid"] = "0", ["sdpMLineIndex"] = 0 });
            Channel.Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
            await Until(() => Peers.Last is { } p && !p.Binary.IsEmpty);
            return Peers.Last!;
        }
    }

    static async Task Until(Func<bool> condition, int ms = 5000)
    {
        var end = DateTime.UtcNow.AddMilliseconds(ms);
        while (!condition()) { if (DateTime.UtcNow > end) throw new TimeoutException("condição não atendida"); await Task.Delay(10); }
    }

    [Fact]
    public async Task Fluxo_completo_aceita_sinaliza_transmite_e_encerra_a_pedido_do_visualizador()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        Assert.Equal("v=0 offer", peer.Offer);
        Assert.Equal(2, peer.Servers.Count);
        Assert.Contains(rig.Channel.Sent, s => s.Event == "answer");
        Assert.Contains(rig.Channel.Sent, s => s.Event == "ice");
        Assert.Contains(rig.Channel.Sent, s => s.Event == "device_ready");
        Assert.Equal(1, peer.Candidates); // candidato do visualizador que chegou antes da oferta foi guardado e aplicado
        Assert.Equal(1, rig.Indicator.Shown);
        Assert.Equal("Ana Gestora", rig.Indicator.Viewer);
        Assert.Contains(peer.Text, t => t.Contains("\"hello\"") && t.Contains("\"monitor\":1"));
        var frame = new FrameAssembler();
        FrameAssembler.Frame? got = null;
        foreach (var chunk in peer.Binary) got = frame.Add(chunk) ?? got;
        Assert.NotNull(got);
        Assert.True(rig.Manager.Status.Active);
        await Until(() => rig.Gateway.Calls.Contains("workstation_live_report_v1"));
        await Until(() => rig.Manager.Status.Path == "relay");

        peer.Viewer("""{"t":"bye"}""");
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.False(rig.Manager.Busy);
        Assert.Equal(1, rig.Indicator.Hidden);
        Assert.True(peer.Disposed);
        Assert.Equal("viewer_closed", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task Video_negociado_envia_quadros_pela_trilha_sem_jpeg_e_libera_a_captura_ao_encerrar()
    {
        var rig = new Rig(); rig.Peers.Video = true;
        rig.Manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey($"wslive:{Session}"));
        rig.Channel.Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await Until(() => rig.Peers.Last is { } p && p.Video.Count >= 2);
        var peer = rig.Peers.Last!;
        Assert.Equal(new[] { "vp8" }, peer.Codecs);
        Assert.Contains(peer.Text, t => t.Contains("\"hello\"") && t.Contains("\"encoder\":\"vp8\""));
        Assert.True(peer.Binary.IsEmpty, "com vídeo negociado nenhum quadro JPEG vai pelo canal de dados");
        Assert.Equal(0, rig.Screen.Captures);
        peer.Viewer("""{"t":"rx","loss":0,"jitter":5,"rtt":30}""");
        peer.Viewer("""{"t":"bye"}""");
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.True(rig.Screen.Released >= 1);
        Assert.Equal("vp8", rig.Gateway.LastArgs["workstation_live_report_v1"]["p_stats"]!["encoder"]!.GetValue<string>());
    }

    [Fact]
    public async Task Video_reduz_a_taxa_de_bits_quando_o_visualizador_relata_perda()
    {
        var rig = new Rig(); rig.Peers.Video = true;
        rig.Manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey($"wslive:{Session}"));
        rig.Channel.Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await Until(() => rig.Encoders.Encoded.Count >= 1);
        var peer = rig.Peers.Last!;
        rig.Encoders.Encoded.TryPeek(out var before);
        for (var i = 0; i < 4; i++) peer.Viewer("""{"t":"rx","loss":0.12,"jitter":400,"rtt":900}""");
        await Until(() => rig.Encoders.Encoded.Any(v => v.Kbps < before.Kbps));
        Assert.True(rig.Encoders.Encoded.Last().Kbps >= 80);
        rig.Manager.Stop("test");
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
    }

    [Fact]
    public async Task Video_sem_relatorios_do_visualizador_encerra_por_travamento()
    {
        var rig = new Rig(); rig.Peers.Video = true;
        var manager = new LiveSessionManager(rig.Gateway, rig.Realtime, rig.Screen, rig.Indicator, rig.Peers, null, rig.Encoders) { StallTimeout = TimeSpan.FromMilliseconds(300), ReportEvery = TimeSpan.FromSeconds(30) };
        manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey($"wslive:{Session}"));
        rig.Channel.Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("stalled", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task Pedido_que_chega_com_a_sessao_anterior_fechando_comeca_em_seguida()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        var segunda = Guid.Parse("99999999-2222-3333-4444-555555555555");
        rig.Manager.Start(segunda); // chega antes de a primeira terminar
        rig.Manager.Stop("server_end", Session);
        await Until(() => rig.Gateway.Calls.Count(c => c == "workstation_live_accept_v1") == 2);
        Assert.Equal(segunda.ToString(), rig.Gateway.LastArgs["workstation_live_accept_v1"]["p_session_id"]!.GetValue<string>());
        Assert.True(peer.Disposed);
        rig.Manager.Stop("test");
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
    }

    [Fact]
    public async Task Encerrar_pela_pessoa_no_computador_descarta_o_pedido_em_espera()
    {
        var rig = new Rig();
        await rig.ConnectAsync();
        rig.Manager.Start(Guid.Parse("99999999-2222-3333-4444-555555555555"));
        rig.Manager.Stop("local_user");
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        await Task.Delay(100);
        Assert.False(rig.Manager.Busy);
        Assert.Equal(1, rig.Gateway.Calls.Count(c => c == "workstation_live_accept_v1"));
    }

    [Fact]
    public async Task Sessao_nao_aceita_nao_abre_indicador_nem_conexao()
    {
        var rig = new Rig(accept: false);
        rig.Manager.Start(Session);
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(0, rig.Indicator.Shown);
        Assert.Null(rig.Peers.Last);
        Assert.Empty(rig.Realtime.Channels);
        Assert.Equal(0, rig.Screen.Captures);
    }

    [Fact]
    public async Task Politica_desativada_no_sincronismo_derruba_a_transmissao_e_libera_a_captura()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        rig.Manager.Reconcile(ScreenSync.Off);
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.True(peer.Disposed);
        Assert.Equal(1, rig.Indicator.Hidden);
        Assert.Equal("policy_disabled", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
        var captures = rig.Screen.Captures;
        await Task.Delay(100);
        Assert.Equal(captures, rig.Screen.Captures); // nenhuma captura depois de encerrar
    }

    [Fact]
    public async Task Servidor_que_encerra_a_sessao_para_a_transmissao()
    {
        var rig = new Rig();
        await rig.ConnectAsync();
        rig.ReportStatus = "ended";
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("server_ended", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
        Assert.Equal(1, rig.Indicator.Hidden);
    }

    [Fact]
    public async Task Conexao_que_falha_encerra()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        peer.Fail();
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("connection_failed", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task Sem_oferta_dentro_do_prazo_encerra_sem_mostrar_indicador()
    {
        var rig = new Rig();
        rig.Manager = new LiveSessionManager(rig.Gateway, rig.Realtime, rig.Screen, rig.Indicator, rig.Peers) { NoOfferTimeout = TimeSpan.FromMilliseconds(150) };
        rig.Manager.Start(Session);
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("no_offer", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
        Assert.Equal(0, rig.Indicator.Shown);
    }

    [Fact]
    public async Task Sem_confirmacao_do_visualizador_limita_quadros_em_voo_e_depois_encerra()
    {
        var rig = new Rig();
        var peers = new FakePeers();
        rig.Manager = new LiveSessionManager(rig.Gateway, rig.Realtime, rig.Screen, rig.Indicator, new NoAckPeers(peers)) { StallTimeout = TimeSpan.FromMilliseconds(300) };
        rig.Manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey($"wslive:{Session}"));
        rig.Channel.Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.True(peers.Last!.Binary.Count <= 12, "no máximo 2 quadros em voo (3 blocos cada), mesmo sem confirmação");
        Assert.Equal("stalled", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task Conexao_sem_canal_de_dados_encerra_com_o_motivo_e_sem_mostrar_indicador()
    {
        var rig = new Rig();
        rig.Manager = new LiveSessionManager(rig.Gateway, rig.Realtime, rig.Screen, rig.Indicator, new ClosedChannelPeers(new FakePeers())) { ChannelTimeout = TimeSpan.FromMilliseconds(200) };
        rig.Manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey($"wslive:{Session}"));
        rig.Channel.Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("channel_timeout", rig.Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>());
        Assert.Contains(rig.Channel.Sent, m => m.Event == "bye" && m.Payload["reason"]!.GetValue<string>() == "channel_timeout");
        Assert.Equal(0, rig.Indicator.Shown);
        Assert.Equal(0, rig.Screen.Captures);
    }

    sealed class ClosedChannelPeers(FakePeers inner) : IRtcPeerFactory
    {
        public IRtcPeer Create() { var p = (FakePeer)inner.Create(); p.OpensChannel = false; return p; }
    }

    sealed class NoAckPeers(FakePeers inner) : IRtcPeerFactory
    {
        public IRtcPeer Create() { var p = (FakePeer)inner.Create(); p.AutoAck = false; return p; }
    }
}
