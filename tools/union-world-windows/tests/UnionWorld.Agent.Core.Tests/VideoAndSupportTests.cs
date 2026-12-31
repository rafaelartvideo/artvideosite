using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class VideoConversionTests
{
    static VideoFrame Convert(int width, int height, (byte B, byte G, byte R) color, int maxWidth, FrameLayout layout)
    {
        var bgra = new byte[width * height * 4];
        for (var i = 0; i < bgra.Length; i += 4) { bgra[i] = color.B; bgra[i + 1] = color.G; bgra[i + 2] = color.R; bgra[i + 3] = 255; }
        var frame = new VideoFrame(layout);
        var handle = GCHandle.Alloc(bgra, GCHandleType.Pinned);
        try { FrameConverter.FromBgra(handle.AddrOfPinnedObject(), width, height, width * 4, maxWidth, layout, frame); }
        finally { handle.Free(); }
        return frame;
    }

    [Theory]
    [InlineData(1920, 1080, 0, 1920, 1080)]     // nativa
    [InlineData(1920, 1080, 3840, 1920, 1080)]  // nunca amplia
    [InlineData(1920, 1080, 1280, 1280, 720)]
    [InlineData(1080, 1920, 0, 1080, 1920)]     // vertical
    [InlineData(1080, 1920, 720, 720, 1280)]
    [InlineData(3440, 1440, 1920, 1920, 804)]   // ultrawide
    [InlineData(1366, 768, 0, 1366, 768)]
    public void Tamanho_preserva_a_proporcao_sem_ampliar(int w, int h, int max, int expectedW, int expectedH) =>
        Assert.Equal((expectedW, expectedH), FrameConverter.Fit(w, h, max));

    [Theory]
    [InlineData(FrameLayout.I420, 0)]
    [InlineData(FrameLayout.Nv12, 0)]
    [InlineData(FrameLayout.I420, 32)]
    [InlineData(FrameLayout.Nv12, 32)]
    public void Cores_viram_yuv_bt601_no_buffer_certo(FrameLayout layout, int maxWidth)
    {
        var red = Convert(64, 36, (0, 0, 255), maxWidth, layout);
        var width = red.Width; var height = red.Height;
        Assert.Equal(width * height * 3 / 2, red.Data.Length);
        Assert.All(red.Data.Take(width * height), y => Assert.InRange(y, 81, 83));
        var (u, v) = layout == FrameLayout.Nv12 ? (red.Data[width * height], red.Data[width * height + 1]) : (red.Data[width * height], red.Data[width * height + width * height / 4]);
        Assert.InRange(u, 89, 91); Assert.InRange(v, 239, 241);
        var white = Convert(64, 36, (255, 255, 255), maxWidth, layout);
        Assert.InRange(white.Data[0], 234, 236);
        Assert.InRange(white.Data[^1], 127, 129);
    }

    [Fact]
    public void Buffer_e_reaproveitado_enquanto_o_tamanho_nao_muda()
    {
        var frame = new VideoFrame(FrameLayout.I420);
        frame.Ensure(64, 36, FrameLayout.I420); var first = frame.Data;
        frame.Ensure(64, 36, FrameLayout.I420); Assert.Same(first, frame.Data);
        frame.Ensure(32, 18, FrameLayout.I420); Assert.NotSame(first, frame.Data);
    }
}

public class AdaptiveVideoTests
{
    static LiveLimits Limits(int fps = 60, int width = 0, int kbps = 30_000, bool adaptive = true) => new(fps, width, 55, kbps) { Adaptive = adaptive };

    [Fact]
    public void Nativa_usa_a_resolucao_do_monitor_e_60_quadros_quando_permitido()
    {
        var q = new AdaptiveQuality(Limits());
        q.SetSource(2560, 1440);
        var t = q.Current();
        Assert.Equal((60, 2560), (t.Fps, t.Width));
        Assert.InRange(t.Kbps, 12_000, 18_000); // 0,07 bit por pixel
    }

    [Fact]
    public void O_antigo_teto_de_4_quadros_no_perfil_normal_nao_existe_mais()
    {
        Assert.Equal(30, new AdaptiveQuality(Limits(fps: 30), LiveProfile.Normal).Current().Fps);
        Assert.Equal(30, new AdaptiveQuality(Limits(fps: 30), LiveProfile.Auto).Current().Fps);
    }

    [Fact]
    public void Pedido_do_visualizador_nunca_passa_do_limite_nem_amplia_a_tela()
    {
        var q = new AdaptiveQuality(Limits(fps: 30, width: 1920));
        q.SetSource(1366, 768);
        q.Request(60, 3840, LiveProfile.Max);
        var t = q.Current();
        Assert.Equal((30, 1366), (t.Fps, t.Width));
        q.Request(15, 1280, null);
        Assert.Equal((15, 1280), (q.Current().Fps, q.Current().Width));
    }

    [Fact]
    public void Congestionamento_reduz_primeiro_a_taxa_depois_os_quadros_e_so_entao_a_largura()
    {
        var q = new AdaptiveQuality(Limits());
        var start = q.Current();
        for (var i = 0; i < 3; i++) q.ObserveVideo(0.1, 0, 0);
        var a = q.Current();
        Assert.True(a.Kbps < start.Kbps && a.Fps == 60 && a.Width == 1920);
        for (var i = 0; i < 2; i++) q.ObserveVideo(0.1, 0, 0);
        var b = q.Current();
        Assert.True(b.Fps == 15 && b.Width == 1920);
        q.ObserveVideo(0.1, 0, 0);
        Assert.True(q.Current().Width < 1920);
    }

    [Fact]
    public void Adaptacao_desligada_mantem_o_configurado()
    {
        var q = new AdaptiveQuality(Limits(adaptive: false));
        var start = q.Current();
        for (var i = 0; i < 8; i++) q.ObserveVideo(0.2, 500, 900);
        Assert.Equal(start, q.Current());
    }

    [Fact]
    public void Teto_de_banda_da_empresa_e_respeitado()
    {
        var q = new AdaptiveQuality(Limits(kbps: 2000), LiveProfile.Max);
        q.SetSource(3840, 2160);
        Assert.Equal(2000, q.Current().Kbps);
    }

    [Fact]
    public void Servidor_novo_manda_v2_e_o_antigo_continua_valendo()
    {
        var novo = LiveLimitsParser.Parse(JsonNode.Parse("""{"max_fps":15,"max_width":1920,"quality":55,"max_kbps":6000,"v2":{"fps":60,"width":0,"kbps":30000,"codec":"h264","preset":"high","hw":false,"adaptive":false,"notice_mode":"off"}}""") as JsonObject, LiveLimits.Default);
        Assert.Equal((60, 0, 30_000), (novo.MaxFps, novo.MaxWidth, novo.MaxKbps));
        Assert.Equal(("h264", "high", false, false, NoticeMode.Off), (novo.Codec, novo.Preset, novo.HardwareAcceleration, novo.Adaptive, novo.Notice));
        var antigo = LiveLimitsParser.Parse(JsonNode.Parse("""{"max_fps":8,"max_width":1280,"quality":60,"max_kbps":2000}""") as JsonObject, LiveLimits.Default);
        Assert.Equal((8, 1280, 2000, "auto", NoticeMode.Full), (antigo.MaxFps, antigo.MaxWidth, antigo.MaxKbps, antigo.Codec, antigo.Notice));
    }
}

sealed class FakeInput : IRemoteInput
{
    public ConcurrentQueue<string> Applied { get; } = new();
    public int Released;
    public void Apply(RemoteInputEvent input, MonitorInfo monitor) => Applied.Enqueue(input.Kind);
    public void ReleaseAll() => Interlocked.Increment(ref Released);
}
sealed class FakeClipboard : ILocalClipboard
{
    public string? Value = "texto local"; public int Reads, Writes;
    public string? GetText() { Reads++; return Value; }
    public void SetText(string text) { Writes++; Value = text; }
}
sealed class FakeFiles : ILocalFiles
{
    public MemoryStream? Written; public string? SavedName; public int Discarded, Picks;
    public (Stream, string, Action) Create(string suggestedName) { Written = new MemoryStream(); return (Written, suggestedName, () => Discarded++); }
    public Task<LocalFile?> PickAsync(string viewer, CancellationToken ct) { Picks++; return Task.FromResult<LocalFile?>(new LocalFile("relatorio.txt", new MemoryStream(new byte[30_000]))); }
    public void Saved(string savedName) => SavedName = savedName;
}
sealed class FakeConsent : IConsentPrompt
{
    public TaskCompletionSource<bool> Answer = new();
    public SupportGrants? Asked;
    public Task<bool> AskAsync(string viewer, SupportGrants requested, TimeSpan timeout, CancellationToken ct) { Asked = requested; ct.Register(() => Answer.TrySetResult(false)); return Answer.Task; }
}

public class SupportControllerTests
{
    sealed class Rig : IDisposable
    {
        public FakeInput Input = new(); public FakeClipboard Clipboard = new(); public FakeFiles Files = new();
        public ConcurrentQueue<string> Sent { get; } = new(); public ConcurrentQueue<byte[]> Binary { get; } = new(); public ConcurrentQueue<(string, long)> Audit { get; } = new();
        public bool AuditOk = true; public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public SupportController Controller;
        public Rig() => Controller = new SupportController(new SupportServices(Input, Clipboard, Files, new FakeConsent()),
            (k, b) => { Audit.Enqueue((k, b)); return Task.FromResult(AuditOk); }, Sent.Enqueue, Binary.Enqueue, () => 0, () => new MonitorInfo(0, "A", 1920, 1080, true))
        { Now = () => Now };
        public void Send(string json) => Controller.Handle(ControlMessages.ParseViewer(json)!);
        public async Task DrainAsync() { await Task.Delay(20); await Controller.IdleAsync(); await Task.Delay(20); }
        public void Dispose() => Controller.Dispose();
    }

    static readonly SupportGrants All = new(true, true, true, true);

    [Fact]
    public async Task Sem_consentimento_nada_e_executado()
    {
        using var r = new Rig();
        Assert.False(r.Controller.Refresh(All)); // o relatório do servidor não libera nada antes da pessoa aceitar
        r.Send("""{"t":"in","k":"md","x":0.5,"y":0.5,"b":0}""");
        r.Send("""{"t":"clip","op":"get"}""");
        r.Send("""{"t":"clip","op":"set","text":"x"}""");
        r.Send("""{"t":"file","op":"offer","id":1,"name":"a.exe","size":10}""");
        r.Send("""{"t":"file","op":"request","id":2}""");
        await r.DrainAsync();
        Assert.Empty(r.Input.Applied);
        Assert.Equal((0, 0, 0), (r.Clipboard.Reads, r.Clipboard.Writes, r.Files.Picks));
        Assert.Null(r.Files.Written);
        Assert.Empty(r.Audit);
    }

    [Fact]
    public async Task Cada_liberacao_vale_sozinha()
    {
        using var r = new Rig();
        r.Controller.Grant(new SupportGrants(true, false, false, false));
        r.Send("""{"t":"in","k":"mm","x":0.1,"y":0.1}""");
        r.Send("""{"t":"clip","op":"get"}""");
        r.Send("""{"t":"file","op":"offer","id":1,"name":"a.txt","size":10}""");
        await r.DrainAsync();
        Assert.Single(r.Input.Applied);
        Assert.Equal(0, r.Clipboard.Reads);
        Assert.Null(r.Files.Written);
        Assert.Contains(r.Sent, s => s.Contains("not_allowed"));
    }

    [Fact]
    public async Task Perder_a_liberacao_solta_as_teclas_e_bloqueia_comandos()
    {
        using var r = new Rig();
        r.Controller.Grant(All);
        r.Send("""{"t":"in","k":"kd","c":"ShiftLeft","key":"Shift","m":4}""");
        Assert.Single(r.Input.Applied);
        var released = r.Input.Released;
        Assert.True(r.Controller.Refresh(SupportGrants.None));
        Assert.True(r.Input.Released > released);
        r.Send("""{"t":"in","k":"md","x":0,"y":0,"b":0}""");
        await r.DrainAsync();
        Assert.Single(r.Input.Applied);
    }

    [Fact]
    public void Liberacao_sem_reconfirmacao_do_servidor_expira()
    {
        using var r = new Rig();
        r.Controller.Grant(All);
        r.Now += TimeSpan.FromSeconds(19);
        Assert.True(r.Controller.Effective.Input);
        r.Now += TimeSpan.FromSeconds(2);
        r.Send("""{"t":"in","k":"mm","x":0,"y":0}""");
        Assert.Empty(r.Input.Applied);
        Assert.False(r.Controller.Effective.Any);
    }

    [Fact]
    public async Task Transferencia_so_acontece_se_o_registro_for_aceito()
    {
        using var r = new Rig { AuditOk = false };
        r.Controller.Grant(All);
        r.Send("""{"t":"clip","op":"set","text":"segredo"}""");
        r.Send("""{"t":"clip","op":"get"}""");
        r.Send("""{"t":"file","op":"offer","id":1,"name":"a.txt","size":10}""");
        r.Send("""{"t":"file","op":"request","id":2}""");
        await r.DrainAsync(); await Task.Delay(100);
        Assert.Equal(0, r.Clipboard.Writes);
        Assert.DoesNotContain(r.Sent, s => s.Contains("texto local"));
        Assert.Null(r.Files.Written);
        Assert.Empty(r.Binary);
    }

    [Fact]
    public async Task Arquivo_recebido_so_e_salvo_completo_e_registrado_sem_nome_nem_conteudo()
    {
        using var r = new Rig();
        r.Controller.Grant(All);
        r.Send("""{"t":"file","op":"offer","id":7,"name":"nota.txt","size":5}""");
        r.Controller.HandleBinary(FileChunk.Pack(7, new byte[] { 1, 2, 3 }));
        r.Controller.HandleBinary(FileChunk.Pack(7, new byte[] { 4, 5 }));
        r.Send("""{"t":"file","op":"end","id":7}""");
        await r.DrainAsync();
        Assert.Equal("nota.txt", r.Files.SavedName);
        Assert.Equal(("file_sent", 5L), r.Audit.Single());
        Assert.Equal(0, r.Files.Discarded);
    }

    [Theory]
    [InlineData(3)]  // faltam bytes
    [InlineData(9)]  // passa do tamanho anunciado
    public async Task Arquivo_com_tamanho_diferente_e_apagado(int length)
    {
        using var r = new Rig();
        r.Controller.Grant(All);
        r.Send("""{"t":"file","op":"offer","id":7,"name":"nota.txt","size":5}""");
        r.Controller.HandleBinary(FileChunk.Pack(7, new byte[length]));
        r.Send("""{"t":"file","op":"end","id":7}""");
        await r.DrainAsync();
        Assert.Null(r.Files.SavedName);
        Assert.Equal(1, r.Files.Discarded);
    }

    [Fact]
    public async Task Fim_da_sessao_corta_o_controle_e_apaga_o_arquivo_pela_metade()
    {
        var r = new Rig();
        r.Controller.Grant(All);
        r.Send("""{"t":"file","op":"offer","id":7,"name":"nota.txt","size":100}""");
        await r.DrainAsync();
        r.Controller.Dispose();
        r.Send("""{"t":"in","k":"md","x":0,"y":0,"b":0}""");
        Assert.Empty(r.Input.Applied);
        Assert.Equal(1, r.Files.Discarded);
        Assert.True(r.Input.Released >= 1);
    }

    [Fact]
    public async Task Arquivo_grande_demais_e_recusado_antes_de_criar()
    {
        using var r = new Rig();
        r.Controller.Grant(All);
        r.Send("{\"t\":\"file\",\"op\":\"offer\",\"id\":1,\"name\":\"a.bin\",\"size\":" + (SupportController.MaxFileBytes + 1) + "}");
        await r.DrainAsync();
        Assert.Null(r.Files.Written);
        Assert.Contains(r.Sent, s => s.Contains("too_large"));
    }
}

public class SupportSessionTests
{
    static readonly Guid Session = Guid.Parse("aaaaaaaa-2222-3333-4444-555555555555");

    sealed class Rig
    {
        public FakeGateway Gateway = new(); public FakeRealtime Realtime = new(); public FakeScreen Screen = new(); public FakeIndicator Indicator = new();
        public FakePeers Peers = new() { Video = true }; public FakeEncoders Encoders = new(); public FakeInput Input = new(); public FakeConsent Consent = new();
        public LiveSessionManager Manager;
        public string Grants = """{"input":true,"clipboard":false,"files_send":false,"files_receive":false}""";
        public Rig(string mode = "support", string notice = "off")
        {
            Gateway.Rpc = (fn, _) => fn switch
            {
                "workstation_live_accept_v1" => JsonNode.Parse("{\"ok\":true,\"topic\":\"wslive:S\",\"monitor\":0,\"profile\":\"auto\",\"viewer\":\"Ana\",\"mode\":\"" + mode + "\",\"grants\":" + Grants +
                    ",\"settings\":{\"max_fps\":15,\"max_width\":1920,\"quality\":55,\"max_kbps\":6000,\"v2\":{\"fps\":30,\"width\":0,\"kbps\":16000,\"notice_mode\":\"" + notice + "\"}}}"),
                "workstation_remote_consent_v1" => JsonNode.Parse("{\"ok\":true,\"grants\":" + Grants + "}"),
                "workstation_live_report_v1" => JsonNode.Parse("{\"status\":\"active\",\"mode\":\"" + mode + "\",\"grants\":" + Grants + "}"),
                _ => null,
            };
            Manager = new LiveSessionManager(Gateway, Realtime, Screen, Indicator, Peers, null, Encoders, new SupportServices(Input, new FakeClipboard(), new FakeFiles(), Consent)) { ReportEvery = TimeSpan.FromMilliseconds(100) };
        }
        public async Task<FakePeer> ConnectAsync()
        {
            Manager.Start(Session);
            await Until(() => Realtime.Channels.ContainsKey("wslive:S"));
            Realtime.Channels["wslive:S"].Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
            await Until(() => Peers.Last is { } p && p.Text.Any(t => t.Contains("\"hello\"")));
            return Peers.Last!;
        }
        public async Task StopAsync() { Manager.Stop("local_user"); await Manager.WaitIdleAsync(TimeSpan.FromSeconds(5)); }
        public string EndReason => Gateway.LastArgs["workstation_live_end_v1"]["p_reason"]!.GetValue<string>();
    }

    static async Task Until(Func<bool> condition, int ms = 5000)
    {
        var end = DateTime.UtcNow.AddMilliseconds(ms);
        while (!condition()) { if (DateTime.UtcNow > end) throw new TimeoutException("condição não atendida"); await Task.Delay(10); }
    }

    [Fact]
    public async Task Suporte_nao_transmite_nem_aceita_comando_antes_do_consentimento()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        peer.Viewer("""{"t":"in","k":"md","x":0.5,"y":0.5,"b":0}""");
        await Task.Delay(150);
        Assert.Empty(peer.Video);
        Assert.Equal(0, rig.Screen.RawCaptures);
        Assert.Empty(rig.Input.Applied);
        Assert.Equal(0, rig.Indicator.Shown);
        Assert.True(rig.Consent.Asked!.Input);
        Assert.Contains(peer.Text, t => t.Contains("\"waiting\""));
        await rig.StopAsync();
        Assert.Equal("local_user", rig.EndReason);
    }

    [Fact]
    public async Task Recusa_encerra_sem_nenhum_quadro()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        rig.Consent.Answer.SetResult(false);
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("consent_denied", rig.EndReason);
        Assert.Empty(peer.Video);
        Assert.False(rig.Gateway.LastArgs["workstation_remote_consent_v1"]["p_granted"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Consentido_transmite_aceita_comandos_e_mostra_aviso_mesmo_com_o_modo_desativado()
    {
        var rig = new Rig(notice: "off");
        var peer = await rig.ConnectAsync();
        rig.Consent.Answer.SetResult(true);
        await Until(() => peer.Video.Count >= 1);
        Assert.Equal((1, true, NoticeMode.Discreet), (rig.Indicator.Shown, rig.Indicator.Control, rig.Indicator.Mode));
        peer.Viewer("""{"t":"in","k":"md","x":0.5,"y":0.5,"b":0}""");
        Assert.Single(rig.Input.Applied);
        await rig.StopAsync();
        Assert.True(rig.Input.Released >= 1);
        peer.Viewer("""{"t":"in","k":"md","x":0.5,"y":0.5,"b":0}""");
        Assert.Single(rig.Input.Applied); // depois do fim nada é executado
        Assert.Equal(1, rig.Indicator.Hidden);
    }

    [Fact]
    public async Task Revogacao_no_servidor_tira_o_controle_durante_a_sessao()
    {
        var rig = new Rig();
        var peer = await rig.ConnectAsync();
        rig.Consent.Answer.SetResult(true);
        await Until(() => peer.Video.Count >= 1);
        rig.Grants = """{"input":false}""";
        await Until(() => peer.Text.Any(t => t.Contains("\"t\":\"grants\"") && t.Contains("\"input\":false")));
        peer.Viewer("""{"t":"in","k":"md","x":0.5,"y":0.5,"b":0}""");
        Assert.Empty(rig.Input.Applied);
        await rig.StopAsync();
    }

    [Fact]
    public async Task Visualizacao_ignora_comandos_de_mouse_e_teclado()
    {
        var rig = new Rig(mode: "view", notice: "full");
        var peer = await rig.ConnectAsync();
        await Until(() => peer.Video.Count >= 1);
        peer.Viewer("""{"t":"in","k":"md","x":0.5,"y":0.5,"b":0}""");
        peer.Viewer("""{"t":"clip","op":"get"}""");
        await Task.Delay(100);
        Assert.Empty(rig.Input.Applied);
        Assert.Null(rig.Consent.Asked);
        Assert.DoesNotContain(peer.Text, t => t.Contains("\"clip\""));
        await rig.StopAsync();
    }

    [Fact]
    public async Task H264_e_preferido_e_um_codificador_quebrado_nao_volta_a_ser_oferecido()
    {
        var rig = new Rig(mode: "view");
        rig.Encoders.Support = new VideoSupport(true, false); rig.Peers.Codec = "h264"; rig.Encoders.Fail = true;
        rig.Manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey("wslive:S"));
        rig.Realtime.Channels["wslive:S"].Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await rig.Manager.WaitIdleAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(new[] { "h264", "vp8" }, rig.Peers.Last!.Codecs);
        Assert.Equal("encoder_failed", rig.EndReason);
        rig.Realtime.Channels.Clear(); rig.Peers.Codec = "vp8"; rig.Encoders.Fail = false;
        rig.Manager.Start(Session);
        await Until(() => rig.Realtime.Channels.ContainsKey("wslive:S"));
        rig.Realtime.Channels["wslive:S"].Raise("offer", new JsonObject { ["sdp"] = "v=0 offer" });
        await Until(() => rig.Peers.Last!.Video.Count >= 1);
        Assert.Equal(new[] { "vp8" }, rig.Peers.Last!.Codecs);
        await rig.StopAsync();
    }

    [Fact]
    public async Task Tela_parada_nao_duplica_quadros_para_parecer_fluida()
    {
        var rig = new Rig(mode: "view");
        rig.Screen.Changing = false;
        var peer = await rig.ConnectAsync();
        await Task.Delay(1500);
        Assert.InRange(peer.Video.Count, 1, 3);
        await rig.StopAsync();
    }

    [Fact]
    public async Task Troca_monitor_parado_confirma_depois_de_enviar_o_primeiro_quadro()
    {
        var rig = new Rig(mode: "view", notice: "full");
        rig.Screen.Changing = false;
        var peer = await rig.ConnectAsync();
        try
        {
            await Until(() => peer.Video.Count >= 1);
            var count = peer.Video.Count;
            peer.Viewer("""{"t":"monitor","i":1}""");
            await Until(() => peer.Text.Any(t => t.Contains("\"hello\"") && t.Contains("\"monitor\":1") && t.Contains("\"monitor_switch_ack\":true")));
            Assert.Contains(rig.Screen.Asked, a => a.Monitor == 1);
            Assert.True(peer.Video.Count > count);
            peer.Viewer("""{"t":"monitor","i":0}""");
            await Until(() => peer.Text.Count(t => t.Contains("\"hello\"") && t.Contains("\"monitor\":0")) >= 2);
            Assert.Equal(1, rig.Indicator.Shown);
        }
        finally { await rig.StopAsync(); }
    }

    [Fact]
    public async Task Monitor_conectado_ou_removido_durante_a_sessao_atualiza_o_visualizador()
    {
        var rig = new Rig(mode: "view");
        var peer = await rig.ConnectAsync();
        await Until(() => peer.Video.Count >= 1);
        var hellos = peer.Text.Count(t => t.Contains("\"hello\""));
        rig.Screen.Displays = new() { new MonitorInfo(0, "A", 1080, 1920, true) };
        await Until(() => peer.Text.Count(t => t.Contains("\"hello\"")) > hellos);
        await Until(() => rig.Screen.Asked.Any(a => a.Width == 1080));
        await rig.StopAsync();
    }
}
