using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Core.Health;

/// <summary>
/// Leva ao CRM o estado dos serviços, o histórico guardado e, quando a empresa pede, as últimas linhas do registro técnico
/// (já sem dados pessoais). Roda depois de um sincronismo bem-sucedido; nada se perde quando o servidor está fora.
/// </summary>
public sealed class HealthReporter(
    IDeviceGateway gateway, HealthMonitor monitor, IConnectivityStore store, IClock clock,
    ControlChannel? control = null, Func<IReadOnlyList<string>>? logLines = null, Action<string>? log = null)
{
    public static readonly TimeSpan Interval = TimeSpan.FromSeconds(60);
    long sentVersion = -1;
    DateTimeOffset lastSent = DateTimeOffset.MinValue, pausedUntil = DateTimeOffset.MinValue;

    public HealthMonitor Monitor => monitor;

    /// <summary>Vencimento do aviso de teste: vale também quando o resto está sem conexão.</summary>
    public void CheckChannel() => control?.CheckProbe();

    public async Task TickAsync(CancellationToken ct)
    {
        var now = clock.Now;
        if (now < pausedUntil) return;
        var probe = control?.BeginProbe();
        var events = store.PeekConnectivity(30);
        var version = monitor.Version;
        if (probe is null && events.Count == 0 && version == sentVersion && now - lastSent < Interval) return;

        var payload = new JsonObject
        {
            ["services"] = monitor.Snapshot(),
            ["events"] = new JsonArray(events.Select(e => (JsonNode?)new JsonObject
            {
                ["service"] = e.Service, ["type"] = e.Type, ["at"] = e.At.ToString("O"), ["reason"] = e.Reason, ["seconds"] = e.Seconds,
            }).ToArray()),
        };
        if (probe is not null) payload["probe"] = probe;
        try
        {
            var result = await gateway.RpcAsync("workstation_device_health_v1", new JsonObject { ["p_payload"] = payload }, ct).ConfigureAwait(false) as JsonObject;
            if (result.Str("status") != "active") { control?.ProbeSent(false); return; }
            store.AcknowledgeConnectivity(events.Select(e => e.Id));
            sentVersion = version; lastSent = now;
            control?.ProbeSent(Flag(result, "probe_sent"));
            if (Flag(result, "log_requested") && logLines is not null)
                await gateway.RpcAsync("workstation_device_log_v1",
                    new JsonObject { ["p_lines"] = new JsonArray(logLines().Select(l => (JsonNode?)JsonValue.Create(l)).ToArray()) }, ct).ConfigureAwait(false);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException or JsonException)
        {
            control?.ProbeSent(false);
            if (ct.IsCancellationRequested) throw;
            // Servidor ainda sem a função: não insiste a cada ciclo.
            if (e is HttpRequestException { StatusCode: HttpStatusCode.NotFound }) pausedUntil = now + TimeSpan.FromHours(1);
            else log?.Invoke("saúde: " + e.Message);
        }
    }

    static bool Flag(JsonObject? o, string key) => o?[key] is JsonValue v && v.TryGetValue<bool>(out var b) && b;
}
