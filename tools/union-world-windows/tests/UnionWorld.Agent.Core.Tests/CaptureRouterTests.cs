using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

/// <summary>Escolha e reserva do mecanismo com fontes falsas, sem placa de vídeo.</summary>
public class CaptureRouterTests
{
    sealed class Source(string backend, Rig rig) : ICaptureSource
    {
        public string Backend => backend;
        public bool Disposed;
        public CaptureUpdate Update(TimeSpan wait) { rig.Waits.Add((backend, wait)); if (rig.Crashes.Remove(backend)) throw Windows(0x887A0005); return rig.Results.GetValueOrDefault(backend, CaptureUpdate.Frame); }
        public void Dispose() => Disposed = true;
    }

    sealed class Rig
    {
        public DateTimeOffset Now = DateTimeOffset.UnixEpoch;
        public Dictionary<string, CaptureUpdate> Results = new();
        public Dictionary<string, Exception> Broken = new();
        public List<Source> Created = new();
        public HashSet<string> Crashes = new();
        public List<(string Backend, TimeSpan Wait)> Waits = new();
        public CaptureHealth Health;
        public CaptureRouter<Source> Router;
        public Rig() { Health = new CaptureHealth(() => Now); Router = new CaptureRouter<Source>(Health, "0", () => Now); }
        public string? Next(string preference, BorderlessState borderless = BorderlessState.Allowed) =>
            Router.Resolve(CaptureSelection.Order(preference, borderless), backend =>
            {
                if (Broken.TryGetValue(backend, out var error)) throw error;
                var source = new Source(backend, this); Created.Add(source); return source;
            }, _ => false)?.Backend;
        public int Count(string backend) => Created.Count(s => s.Backend == backend);
    }

    static Exception Windows(uint code) => new InvalidOperationException("x") { HResult = unchecked((int)code) };

    [Theory]
    [InlineData("auto", "wgc")]
    [InlineData("wgc", "wgc")]
    [InlineData("dxgi", "dxgi")]
    [InlineData("gdi", "gdi")]
    public void Cada_opcao_usa_o_proprio_mecanismo_sem_motivo_de_reserva(string preference, string expected)
    {
        var rig = new Rig();
        for (var i = 0; i < 5; i++) Assert.Equal(expected, rig.Next(preference));
        Assert.Null(rig.Router.Reason);
        Assert.Single(rig.Created);
    }

    [Fact]
    public void Automatico_no_windows_10_usa_dxgi()
    {
        var rig = new Rig();
        Assert.Equal("dxgi", rig.Next("auto", BorderlessState.Unsupported));
    }

    [Fact]
    public void Dxgi_escolhido_sem_a_primeira_imagem_espera_sem_usar_outro_mecanismo()
    {
        var rig = new Rig { Results = { ["dxgi"] = CaptureUpdate.NoImage } };
        for (var i = 0; i < 300; i++) { Assert.Null(rig.Next("dxgi")); rig.Now += TimeSpan.FromMilliseconds(33); }
        Assert.Equal((1, 0, 0), (rig.Count("dxgi"), rig.Count("wgc"), rig.Count("gdi")));
        Assert.True(rig.Router.AwaitingFirstImage);
        Assert.Contains("aguardando a primeira mudança", rig.Router.Reason);

        rig.Results["dxgi"] = CaptureUpdate.Frame; // a tela mudou
        Assert.Equal("dxgi", rig.Next("dxgi"));
        Assert.Null(rig.Router.Reason);
        Assert.False(rig.Router.AwaitingFirstImage);
        Assert.Equal(1, rig.Count("dxgi"));
    }

    [Theory]
    [InlineData("dxgi")]
    [InlineData("wgc")]
    [InlineData("gdi")]
    public void Escolha_manual_que_falha_informa_o_motivo_sem_trocar_de_mecanismo(string preference)
    {
        var rig = new Rig { Broken = { [preference] = Windows(0x887A0004) } };
        for (var i = 0; i < 30 * 20; i++) { Assert.Null(rig.Next(preference)); rig.Now += TimeSpan.FromMilliseconds(33); }
        Assert.Empty(rig.Created);
        Assert.Contains("0x887A0004", rig.Router.Reason);
        Assert.False(rig.Router.AwaitingFirstImage);

        rig.Broken.Clear(); // sem o descanso longo: o escolhido volta em segundos
        rig.Now += TimeSpan.FromSeconds(4);
        Assert.Equal(preference, rig.Next(preference));
        Assert.Null(rig.Router.Reason);
    }

    [Fact]
    public void Automatico_com_o_preferido_recusado_mantem_a_mesma_reserva_e_informa_o_codigo()
    {
        var rig = new Rig { Broken = { ["wgc"] = Windows(0x887A0004) } };
        for (var i = 0; i < 30 * 60; i++) { Assert.Equal("dxgi", rig.Next("auto")); rig.Now += TimeSpan.FromMilliseconds(33); }
        Assert.Equal(1, rig.Count("dxgi"));
        Assert.Contains("placa de vídeo", rig.Router.Reason);
        Assert.Contains("0x887A0004", rig.Router.Reason);
        Assert.False(rig.Health.Usable("0:wgc"));

        rig.Broken.Clear(); // passado o descanso, o preferido volta sozinho
        rig.Now += TimeSpan.FromMinutes(3);
        Assert.Equal("wgc", rig.Next("auto"));
        Assert.Null(rig.Router.Reason);
    }

    [Fact]
    public void Acesso_perdido_recria_o_preferido_sem_passar_pela_reserva()
    {
        var rig = new Rig();
        rig.Next("dxgi");
        var first = rig.Created[0];
        rig.Results["dxgi"] = CaptureUpdate.Lost;
        rig.Created.Clear();
        var calls = 0;
        var source = rig.Router.Resolve(new[] { "dxgi", "wgc", "gdi" }, backend => { calls++; rig.Results[backend] = CaptureUpdate.Frame; var s = new Source(backend, rig); return s; }, _ => false);
        Assert.Equal(("dxgi", 1, true), (source!.Backend, calls, first.Disposed));
    }

    [Fact]
    public void Trocar_a_opcao_durante_o_uso_fecha_o_mecanismo_anterior()
    {
        var rig = new Rig();
        Assert.Equal("wgc", rig.Next("wgc"));
        rig.Results["dxgi"] = CaptureUpdate.NoImage;
        rig.Router.Retry();
        // O mecanismo que deixou de ser o escolhido não continua entregando.
        Assert.Null(rig.Next("dxgi"));
        Assert.True(rig.Created[0].Disposed);
        rig.Results["dxgi"] = CaptureUpdate.Frame;
        Assert.Equal("dxgi", rig.Next("dxgi"));
        rig.Router.Retry();
        Assert.Equal("gdi", rig.Next("gdi"));
        Assert.All(rig.Created.Where(s => s.Backend != "gdi"), s => Assert.True(s.Disposed));
        rig.Router.Retry();
        rig.Results["wgc"] = CaptureUpdate.Frame;
        Assert.Equal("wgc", rig.Next("wgc"));
        Assert.Null(rig.Router.Reason);
        rig.Router.Dispose();
        Assert.All(rig.Created, s => Assert.True(s.Disposed));
    }

    [Theory]
    [InlineData("dxgi", "dxgi")]
    [InlineData("wgc", "wgc")]
    public void Fonte_que_lanca_durante_o_uso_e_recriada_sem_derrubar_a_transmissao(string preference, string expected)
    {
        var rig = new Rig();
        rig.Next(preference);
        rig.Crashes.Add(preference);
        Assert.Equal(expected, rig.Next(preference));
        Assert.True(rig.Created[0].Disposed);
        Assert.Equal(2, rig.Count(preference));
    }

    [Fact]
    public void Sem_nenhum_mecanismo_devolve_nulo()
    {
        var rig = new Rig { Broken = { ["wgc"] = Windows(0x80070005), ["dxgi"] = Windows(0x80070005), ["gdi"] = Windows(0x80070005) } };
        Assert.Null(rig.Next("wgc"));
        Assert.Contains("0x80070005", rig.Router.Reason);
    }

    [Fact]
    public void Jitter_de_tela_parada_nao_reduz_quadros_nem_resolucao()
    {
        var limits = new LiveLimits(30, 1280, 55, 8000);
        var quality = new AdaptiveQuality(limits);
        var full = quality.Current();
        for (var i = 0; i < 20; i++) quality.ObserveVideo(0, 970, 40, steady: false);
        Assert.Equal(full, quality.Current());
        for (var i = 0; i < 8; i++) quality.ObserveVideo(0, 970, 40);
        Assert.True(quality.Current().Fps < full.Fps);
        // Perda e latência continuam valendo mesmo em ritmo irregular.
        var other = new AdaptiveQuality(limits);
        for (var i = 0; i < 8; i++) other.ObserveVideo(0.1, 0, 40, steady: false);
        Assert.True(other.Current().Fps < full.Fps);
    }

    [Fact]
    public void Estatisticas_informam_pedido_efetivo_e_motivo()
    {
        var json = System.Text.Json.Nodes.JsonNode.Parse(ControlMessages.Stats(1, 2, 3, 4, "direct", 5, new CaptureState("dxgi", "wgc", new string('a', 300), false)))!;
        Assert.Equal(("dxgi", "wgc", 160), (json["capture_requested"]!.GetValue<string>(), json["capture"]!.GetValue<string>(), json["capture_note"]!.GetValue<string>().Length));
    }
}
