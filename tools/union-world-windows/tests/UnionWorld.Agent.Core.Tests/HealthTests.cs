using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Health;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class HealthTests
{
    static SqlitePendingStore Store() => new(Path.Combine(Directory.CreateTempSubdirectory("uw-health").FullName, "queue.db"));

    [Fact]
    public void So_as_transicoes_viram_historico_com_o_tempo_de_recuperacao()
    {
        var clock = new FakeClock(); using var store = Store();
        var monitor = new HealthMonitor(clock, store);
        monitor.Report("control", "ok");
        monitor.Report("control", "down", "channel_lost");
        clock.Now = clock.Now.AddSeconds(30);
        monitor.Report("control", "down", "channel_lost");
        monitor.Report("control", "down", "probe_lost"); // muda o motivo, não é outra queda
        clock.Now = clock.Now.AddSeconds(30);
        monitor.Report("control", "ok");
        monitor.Report("print", "off");
        var events = store.PeekConnectivity(10);
        Assert.Equal(new[] { ("lost", "channel_lost", (int?)null), ("restored", "probe_lost", 60) }, events.Select(e => (e.Type, e.Reason!, e.Seconds)));
        var snapshot = monitor.Snapshot();
        Assert.Equal(("ok", "off"), (snapshot["control"]!["s"]!.GetValue<string>(), snapshot["print"]!["s"]!.GetValue<string>()));
        store.AcknowledgeConnectivity(events.Select(e => e.Id));
        Assert.Empty(store.PeekConnectivity(10));
    }

    [Fact]
    public void Queda_termina_mesmo_quando_o_servico_volta_como_desativado()
    {
        // Computador sem impressora física: depois da queda a impressão volta como "off", e a recuperação precisa ficar registrada.
        var clock = new FakeClock(); using var store = Store();
        var monitor = new HealthMonitor(clock, store);
        monitor.Report("print", "off");
        monitor.Report("print", "down", "service_error");
        clock.Now = clock.Now.AddSeconds(45);
        monitor.Report("print", "off");
        Assert.Equal(new[] { ("lost", (int?)null), ("restored", 45) }, store.PeekConnectivity(10).Select(e => (e.Type, e.Seconds)));
    }

    [Fact]
    public void O_sincronismo_gera_historico_mas_nao_vai_no_resumo()
    {
        using var store = Store();
        var monitor = new HealthMonitor(new FakeClock(), store);
        monitor.Report(AgentServices.Server, "down", "server_unreachable");
        Assert.Empty(monitor.Snapshot());
        Assert.Single(store.PeekConnectivity(10));
    }

    [Theory]
    [InlineData("login de maria@exemplo.com.br", "maria@")]
    [InlineData("Bearer eyJhbGciOiJIUzI1NiJ9.abcdef.ghijk", "eyJ")]
    [InlineData(@"arquivo C:\Users\Joana Silva\AppData\x.log", "Joana")]
    [InlineData("arquivo C:/Users/Joana/AppData", "Joana")]
    [InlineData("password=abc123&x=1", "abc123")]
    [InlineData("refresh_token: v1.curto", "v1.curto")]
    [InlineData("Authorization: Bearer abc.def", "abc.def")]
    [InlineData("chave sb_publishable_abcdef123456", "abcdef123456")]
    [InlineData("candidato 192.168.0.14 porta 5000", "192.168.0.14")]
    [InlineData("GET https://x.supabase.co/a?apikey=segredo", "segredo")]
    [InlineData("usuario rafael.souza entrou", "rafael.souza")]
    public void Registro_tecnico_sai_sem_dados_pessoais_nem_segredos(string line, string forbidden)
    {
        var clean = LogRedactor.Clean(line, 300, "rafael.souza");
        Assert.DoesNotContain(forbidden, clean, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Registro_tecnico_preserva_o_que_serve_ao_suporte_e_so_le_o_final()
    {
        const string useful = "captura: monitor 1, pedido dxgi, em uso nenhum (DXGI aberto) [0x887A0004]";
        Assert.Equal(useful, LogRedactor.Clean(useful));
        var path = Path.GetTempFileName();
        File.WriteAllLines(path, Enumerable.Range(1, 500).Select(i => "linha " + i));
        var tail = LogRedactor.Tail(path, 200);
        Assert.Equal((200, "linha 301", "linha 500"), (tail.Count, tail[0], tail[^1]));
        Assert.Empty(LogRedactor.Tail(path + ".nao-existe", 10));
    }

    sealed class Realtime : IRealtimeConnection
    {
        public readonly FakeChannel Channel = new();
        public int Reconnects;
        public bool Connected => true;
        public void Reconnect(string why) => Reconnects++;
        public Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct) => Task.FromResult<IRealtimeChannel>(Channel);
    }

    [Fact]
    public async Task Um_aviso_de_teste_perdido_e_confirmado_antes_de_marcar_o_canal()
    {
        var clock = new FakeClock(); var realtime = new Realtime(); using var store = Store();
        var monitor = new HealthMonitor(clock, store);
        var control = new ControlChannel(realtime, "x", null, monitor, clock);
        using var cts = new CancellationTokenSource();
        var running = control.RunAsync(cts.Token);
        Assert.Equal("ok", monitor.Get("control")!.State);

        void Miss() { Assert.NotNull(control.BeginProbe()); control.ProbeSent(true); clock.Now = clock.Now.AddSeconds(46); control.CheckProbe(); }
        Miss();
        Assert.Equal(("ok", 0), (monitor.Get("control")!.State, realtime.Reconnects));
        Miss();
        Assert.Equal(("down", "probe_lost", 1), (monitor.Get("control")!.State, monitor.Get("control")!.Reason, realtime.Reconnects));

        clock.Now = clock.Now.AddSeconds(61);
        var nonce = control.BeginProbe()!;
        realtime.Channel.Raise("probe", new JsonObject { ["nonce"] = "outro" });
        Assert.Equal("down", monitor.Get("control")!.State);
        realtime.Channel.Raise("probe", new JsonObject { ["nonce"] = nonce }); // chega antes da resposta do pedido
        control.ProbeSent(true);
        Assert.Equal("ok", monitor.Get("control")!.State);
        Assert.Null(control.BeginProbe()); // só de novo depois do intervalo

        // Servidor que não envia o aviso de teste (versão anterior) não marca falha.
        clock.Now = clock.Now.AddMinutes(6);
        Assert.NotNull(control.BeginProbe());
        control.ProbeSent(false);
        clock.Now = clock.Now.AddMinutes(2); control.CheckProbe();
        Assert.Equal("ok", monitor.Get("control")!.State);
        cts.Cancel(); await running;
    }

    [Fact]
    public async Task Relato_de_saude_envia_o_historico_o_registro_pedido_e_tolera_servidor_antigo()
    {
        var clock = new FakeClock(); using var store = Store();
        var monitor = new HealthMonitor(clock, store);
        var gateway = new FakeGateway
        {
            Rpc = (name, _) => name == "workstation_device_health_v1" ? JsonNode.Parse("""{"status":"active","probe_sent":false,"log_requested":true}""") : JsonNode.Parse("""{"ok":true}"""),
        };
        var reporter = new HealthReporter(gateway, monitor, store, clock, logLines: () => new[] { "uma linha" });
        monitor.Report("print", "down", "service_error");
        await reporter.TickAsync(default);
        Assert.Equal(new[] { "workstation_device_health_v1", "workstation_device_log_v1" }, gateway.Calls);
        Assert.Equal("print", gateway.LastArgs["workstation_device_health_v1"]["p_payload"]!["events"]![0]!["service"]!.GetValue<string>());
        Assert.Equal("uma linha", gateway.LastArgs["workstation_device_log_v1"]["p_lines"]![0]!.GetValue<string>());
        Assert.Empty(store.PeekConnectivity(10));
        await reporter.TickAsync(default); // nada mudou: espera o intervalo
        Assert.Equal(2, gateway.Calls.Count);

        gateway.Rpc = (_, _) => throw new HttpRequestException("x", null, HttpStatusCode.NotFound);
        monitor.Report("print", "ok");
        await reporter.TickAsync(default);
        clock.Now = clock.Now.AddMinutes(10);
        await reporter.TickAsync(default);
        Assert.Equal(3, gateway.Calls.Count); // servidor sem a função: pausa de 1 h, sem perder o histórico
        Assert.Single(store.PeekConnectivity(10));
    }

    sealed class Handler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => Task.FromResult(respond(request));
    }

    static HttpResponseMessage Json(HttpStatusCode code, string body = "{}") => new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    [Fact]
    public async Task Token_de_renovacao_perdido_volta_pela_senha_do_computador()
    {
        var grants = new List<string>();
        var clock = new FakeClock();
        using var http = new HttpClient(new Handler(request =>
        {
            var grant = request.RequestUri!.Query;
            grants.Add(grant.Contains("password") ? "password" : "refresh");
            return grant.Contains("password") ? Json(HttpStatusCode.OK, """{"access_token":"a","refresh_token":"r","expires_in":3600}""") : Json(HttpStatusCode.BadRequest);
        }));
        var api = new SupabaseDeviceApi(http, new DeviceCredentials("https://x.example", "k", "e", "p", "w", "o"), clock);
        await api.AccessTokenAsync(default);
        clock.Now = clock.Now.AddHours(2);
        Assert.Equal("a", await api.AccessTokenAsync(default));
        Assert.Equal(new[] { "password", "refresh", "password" }, grants);
    }

    [Fact]
    public async Task Pane_no_servidor_nao_encerra_o_agente_e_a_espera_para_em_2_minutos()
    {
        var clock = new FakeClock(); var failing = true;
        var api = new FakeApi
        {
            // Resposta inesperada (não é falha de rede): antes encerrava o agente.
            Handler = _ => failing ? throw new System.Text.Json.JsonException("página de erro") : new SyncResult("active", "x", new SyncPolicy(false, false, false, false, 60, 300), true, true),
        };
        var runtime = new AgentRuntime(api, new FakeProbe(), new MemoryStore(), clock, "1.0.0", _ => { });
        for (var i = 0; i < 4 * 60; i++) { await runtime.TickAsync(default); clock.Now = clock.Now.AddSeconds(15); } // 1 h fora
        Assert.InRange(api.Payloads.Count, 30, 40);
        failing = false;
        var before = api.Payloads.Count;
        for (var i = 0; i < 9; i++) { await runtime.TickAsync(default); clock.Now = clock.Now.AddSeconds(15); }
        Assert.True(api.Payloads.Count > before);

        // Conexão em tempo real de volta: não espera o intervalo.
        failing = true;
        for (var i = 0; i < 40; i++) { await runtime.TickAsync(default); clock.Now = clock.Now.AddSeconds(15); }
        failing = false; before = api.Payloads.Count;
        runtime.Nudge();
        await runtime.TickAsync(default);
        Assert.Equal(before + 1, api.Payloads.Count);
    }
}
