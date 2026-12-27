using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

sealed class FakeClock : IClock { public DateTimeOffset Now { get; set; } = DateTimeOffset.Parse("2026-12-23T10:00:00Z"); }

sealed class FakeProbe : IHostProbe
{
    public int Reads;
    public string Hostname => "PC-01";
    public string OsDescription => "Windows 11";
    public string WindowsUser => "operador";
    public bool IsSessionLocked() { Reads++; return false; }
    public int IdleSeconds() { Reads++; return 1; }
    public string? ForegroundProcessName() { Reads++; return "chrome"; }
    public IReadOnlyDictionary<string, object> Inventory() => new Dictionary<string, object> { ["ram_gb"] = 16 };
}

sealed class FakeApi : IDeviceApi
{
    public Func<JsonObject, SyncResult>? Handler;
    public List<JsonObject> Payloads { get; } = new();
    public Task<SyncResult> SyncAsync(JsonObject payload, CancellationToken ct)
    {
        Payloads.Add((JsonObject)payload.DeepClone());
        return Task.FromResult(Handler!(payload));
    }
}

sealed class MemoryStore : IPendingStore
{
    readonly List<PendingEvent> items = new();
    readonly Dictionary<string, string> state = new();
    long next = 1;
    public void Enqueue(string type, DateTimeOffset at, string? note = null) => items.Add(new PendingEvent(next++, type, at, note));
    public IReadOnlyList<PendingEvent> Peek(int max) => items.Take(max).ToList();
    public void Acknowledge(IEnumerable<long> ids) { var set = ids.ToHashSet(); items.RemoveAll(e => set.Contains(e.Id)); }
    public int Count() => items.Count;
    public string? GetState(string key) => state.GetValueOrDefault(key);
    public void SetState(string key, string value) => state[key] = value;
    public void Dispose() { }
}

public class RuntimeTests
{
    static SyncResult Result(bool monitoring, string status = "active") =>
        new(status, "Caixa 1", new SyncPolicy(monitoring, monitoring, false, monitoring, 60, 300), true, true);

    [Fact]
    public async Task Com_monitoramento_desligado_nao_le_o_sistema_nem_envia_presenca()
    {
        var clock = new FakeClock(); var probe = new FakeProbe(); var api = new FakeApi { Handler = _ => Result(false) };
        var runtime = new AgentRuntime(api, probe, new MemoryStore(), clock, "1.0.0", _ => { });
        for (var i = 0; i < 6; i++) { await runtime.TickAsync(default); clock.Now = clock.Now.AddSeconds(15); }
        Assert.Equal(0, probe.Reads);
        Assert.All(api.Payloads, p => { Assert.Null(p["presence"]); Assert.Null(p["windows_user"]); Assert.Null(p["inventory"]); });
    }

    [Fact]
    public async Task Com_monitoramento_ligado_envia_presenca_e_inventario_uma_vez()
    {
        var clock = new FakeClock(); var probe = new FakeProbe(); var api = new FakeApi { Handler = _ => Result(true) };
        var runtime = new AgentRuntime(api, probe, new MemoryStore(), clock, "1.0.0", _ => { });
        for (var i = 0; i < 12; i++) { await runtime.TickAsync(default); clock.Now = clock.Now.AddSeconds(15); }
        Assert.True(probe.Reads > 0);
        var withPresence = api.Payloads.Where(p => p["presence"] is not null).ToList();
        Assert.NotEmpty(withPresence);
        Assert.Equal("operador", withPresence[0]["windows_user"]!.GetValue<string>());
        Assert.Single(api.Payloads, p => p["inventory"] is not null);
        Assert.All(api.Payloads, p => Assert.Null(p["presence"]?["apps"]?.AsObject().FirstOrDefault().Key)); // app em primeiro plano desligado na política
    }

    [Fact]
    public async Task Falha_de_rede_mantem_a_fila_e_reenvia_ao_reconectar()
    {
        var clock = new FakeClock(); var store = new MemoryStore(); store.Enqueue("agent_started", clock.Now);
        var calls = 0; var api = new FakeApi();
        api.Handler = _ => ++calls == 1 ? throw new HttpRequestException("sem rede") : Result(false);
        var runtime = new AgentRuntime(api, new FakeProbe(), store, clock, "1.0.0", _ => { });
        await runtime.TickAsync(default);
        Assert.Equal(1, store.Count());
        clock.Now = clock.Now.AddMinutes(5);
        await runtime.TickAsync(default);
        Assert.Equal(0, store.Count());
        Assert.NotNull(api.Payloads[1]["events"]);
    }

    [Fact]
    public async Task Revogado_para_o_agente_e_publica_o_estado()
    {
        var statuses = new List<AgentStatus>();
        var api = new FakeApi { Handler = _ => Result(false, "revoked") };
        var runtime = new AgentRuntime(api, new FakeProbe(), new MemoryStore(), new FakeClock(), "1.0.0", statuses.Add);
        await runtime.TickAsync(default);
        Assert.True(runtime.Revoked);
        Assert.Equal("revoked", statuses[^1].State);
    }

    [Fact]
    public async Task Credencial_rejeitada_nao_derruba_o_agente_e_faz_recuo()
    {
        var statuses = new List<AgentStatus>(); var clock = new FakeClock();
        var api = new FakeApi { Handler = _ => throw new DeviceAuthException("rejeitada") };
        var runtime = new AgentRuntime(api, new FakeProbe(), new MemoryStore(), clock, "1.0.0", statuses.Add);
        await runtime.TickAsync(default);
        await runtime.TickAsync(default); // dentro do recuo: não chama de novo
        Assert.Single(api.Payloads);
        Assert.Equal("auth-error", statuses[^1].State);
    }

    [Fact]
    public void Resposta_do_servidor_e_interpretada_com_limites_seguros()
    {
        var json = JsonNode.Parse("""{"status":"active","name":"X","policy":{"monitoring_enabled":true,"heartbeat_seconds":1,"idle_threshold_seconds":999999},"agents":{"print":false}}""")!.AsObject();
        var result = SupabaseDeviceApi.Parse(json);
        Assert.True(result.Policy.MonitoringEnabled);
        Assert.Equal(30, result.Policy.HeartbeatSeconds);
        Assert.Equal(3600, result.Policy.IdleThresholdSeconds);
        Assert.False(result.PrintAgent);
        Assert.True(result.MonitoringAgent);
    }
}
