using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core;

public sealed class AgentRuntime
{
    public static readonly TimeSpan SampleInterval = TimeSpan.FromSeconds(15);
    readonly IDeviceApi api;
    readonly IHostProbe probe;
    readonly IPendingStore store;
    readonly IClock clock;
    readonly string agentVersion;
    readonly Action<AgentStatus> publish;
    readonly Action<string> log;
    readonly PresenceAccumulator presence = new();
    SyncPolicy policy = SyncPolicy.Off;
    bool monitoringAgent = true;
    string? name;
    bool? wasLocked;
    string? lastInventoryHash;
    DateTimeOffset lastInventorySent = DateTimeOffset.MinValue;
    DateTimeOffset? lastSyncOk;
    DateTimeOffset nextSync = DateTimeOffset.MinValue;
    int failures;

    public bool Revoked { get; private set; }

    public AgentRuntime(IDeviceApi api, IHostProbe probe, IPendingStore store, IClock clock, string agentVersion, Action<AgentStatus> publish, Action<string>? log = null)
    {
        this.api = api; this.probe = probe; this.store = store; this.clock = clock; this.agentVersion = agentVersion; this.publish = publish; this.log = log ?? (_ => { });
    }

    bool Collecting => policy.MonitoringEnabled && monitoringAgent;

    /// <summary>Uma amostra e, se estiver na hora, uma sincronização. Falha de rede nunca derruba o agente.</summary>
    public async Task TickAsync(CancellationToken ct)
    {
        var now = clock.Now;
        if (Collecting && policy.PresenceEnabled)
        {
            var locked = probe.IsSessionLocked();
            if (wasLocked is not null && wasLocked != locked) store.Enqueue(locked ? "lock" : "unlock", now);
            wasLocked = locked;
            presence.Tick(now, locked, probe.IdleSeconds(), policy.IdleThresholdSeconds, policy.ForegroundAppEnabled ? probe.ForegroundProcessName() : null);
        }
        else
        {
            wasLocked = null; // sem coleta, sem leitura do sistema
        }
        if (now < nextSync) return;
        try
        {
            var result = await api.SyncAsync(BuildPayload(now), ct).ConfigureAwait(false);
            if (result.Status == "revoked") { Revoked = true; Publish("revoked", "Este computador foi desvinculado no CRM.", now); return; }
            AcknowledgeSent();
            policy = result.Policy; name = result.Name; monitoringAgent = result.MonitoringAgent;
            lastSyncOk = now; failures = 0;
            nextSync = now.AddSeconds(policy.HeartbeatSeconds);
            Publish("online", Collecting ? "Conectado. Presença e inventário ativos conforme a política da empresa." : "Conectado. Monitoramento desativado pela empresa.", now);
        }
        catch (DeviceAuthException e)
        {
            failures++; nextSync = now.AddSeconds(Math.Min(600, 60 * (1 << Math.Min(failures, 4))));
            log("auth: " + e.Message);
            Publish("auth-error", e.Message + " Peça um novo código no CRM se o problema continuar.", now);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException)
        {
            if (ct.IsCancellationRequested) throw;
            failures++; nextSync = now.AddSeconds(Math.Min(600, 30 * (1 << Math.Min(failures, 4))));
            log("sync: " + e.Message);
            Publish("offline", "Sem conexão com o CRM. Os dados ficam na fila local e serão enviados ao reconectar.", now);
        }
    }

    IReadOnlyList<PendingEvent> inFlight = Array.Empty<PendingEvent>();

    JsonObject BuildPayload(DateTimeOffset now)
    {
        var payload = new JsonObject { ["agent_version"] = agentVersion, ["hostname"] = probe.Hostname, ["os"] = probe.OsDescription };
        inFlight = store.Peek(20);
        var events = new JsonArray();
        foreach (var e in inFlight) events.Add(new JsonObject { ["type"] = e.Type, ["at"] = e.At.ToString("O"), ["note"] = e.Note });
        if (events.Count > 0) payload["events"] = events;
        if (Collecting)
        {
            payload["windows_user"] = probe.WindowsUser;
            if (policy.PresenceEnabled && presence.Snapshot() is { } day)
            {
                var apps = new JsonObject();
                if (policy.ForegroundAppEnabled) foreach (var (k, v) in day.Apps) apps[k] = v;
                payload["presence"] = new JsonObject
                {
                    ["day"] = day.Day.ToString("yyyy-MM-dd"), ["online_seconds"] = day.OnlineSeconds, ["active_seconds"] = day.ActiveSeconds,
                    ["idle_seconds"] = day.IdleSeconds, ["locked_seconds"] = day.LockedSeconds, ["apps"] = apps,
                };
            }
            if (policy.InventoryEnabled)
            {
                var inventory = JsonSerializer.SerializeToNode(probe.Inventory())!;
                var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(inventory.ToJsonString())));
                if (hash != lastInventoryHash || now - lastInventorySent > TimeSpan.FromHours(24))
                {
                    payload["inventory"] = inventory; lastInventoryHash = hash; lastInventorySent = now;
                }
            }
        }
        return payload;
    }

    void AcknowledgeSent()
    {
        if (inFlight.Count > 0) store.Acknowledge(inFlight.Select(e => e.Id));
        inFlight = Array.Empty<PendingEvent>();
    }

    void Publish(string state, string message, DateTimeOffset now) =>
        publish(new AgentStatus(state, message, lastSyncOk, agentVersion, name, Collecting, store.Count(), now));

    public async Task RunAsync(CancellationToken ct)
    {
        store.Enqueue("agent_started", clock.Now);
        if (Environment.TickCount64 < 5 * 60 * 1000) store.Enqueue("boot", clock.Now - TimeSpan.FromMilliseconds(Environment.TickCount64));
        Publish("starting", "Iniciando…", clock.Now);
        try
        {
            while (!ct.IsCancellationRequested && !Revoked)
            {
                await TickAsync(ct).ConfigureAwait(false);
                await Task.Delay(SampleInterval, ct).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) { }
        if (!Revoked) { store.Enqueue("agent_stopped", clock.Now); Publish("stopped", "Agente parado.", clock.Now); }
    }
}
