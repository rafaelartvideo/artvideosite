using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Health;
using UnionWorld.Agent.Core.Ipc;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Core.Update;

namespace UnionWorld.Agent.Core;

public sealed class AgentRuntime : IAgentControlHandler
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
    bool printAgent = true;
    AgentStatus? current;
    string? name;
    bool? wasLocked;
    string? lastInventoryHash;
    DateTimeOffset lastInventorySent = DateTimeOffset.MinValue;
    DateTimeOffset? lastSyncOk;
    DateTimeOffset nextSync = DateTimeOffset.MinValue;
    int failures;
    readonly ScreenServices? services;
    /// <summary>Saúde por serviço, histórico de quedas e diagnóstico pedido pelo CRM.</summary>
    readonly HealthReporter? health;
    ScreenSync screenSync = ScreenSync.Off;
    string liveState = "active";
    bool policyKnown;
    volatile bool nudged;

    public bool Revoked { get; private set; }
    public ScreenSync Screen => screenSync;

    public AgentRuntime(IDeviceApi api, IHostProbe probe, IPendingStore store, IClock clock, string agentVersion, Action<AgentStatus> publish, Action<string>? log = null, ScreenServices? services = null, HealthReporter? health = null)
    {
        this.services = services; this.health = health;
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
            var idle = probe.IdleSeconds();
            liveState = locked ? "locked" : idle >= policy.IdleThresholdSeconds ? "idle" : "active";
            presence.Tick(now, locked, idle, policy.IdleThresholdSeconds, policy.ForegroundAppEnabled ? probe.ForegroundProcessName() : null);
        }
        else
        {
            wasLocked = null; // sem coleta, sem leitura do sistema
        }
        await ScreenTickAsync(now, ct).ConfigureAwait(false);
        SampleHealth();
        if (nudged) { nudged = false; if (failures > 0) nextSync = DateTimeOffset.MinValue; }
        if (now >= nextSync) await SyncOnceAsync(now, ct).ConfigureAwait(false);
        // Com o sincronismo em dia, o estado dos serviços e o histórico seguem para o CRM.
        if (health is not null && failures == 0 && policyKnown && !Revoked)
        {
            try { await health.TickAsync(ct).ConfigureAwait(false); }
            catch (Exception e) when (!ct.IsCancellationRequested) { log("saúde: " + e.GetType().Name + " " + e.Message); }
        }
    }

    /// <summary>A conexão em tempo real voltou: quem estava sem sincronizar tenta já, sem esperar o fim do intervalo.</summary>
    public void Nudge() => nudged = true;

    /// <summary>Captura e envio de telas, a partir da última tentativa de cada um.</summary>
    void SampleHealth()
    {
        if (health is null) return;
        health.CheckChannel();
        if (services is null) return;
        if (!screenSync.LiveEnabled && !screenSync.CaptureEnabled) health.Monitor.Report(AgentServices.Capture, HealthStates.Off);
        else if (services.Screen.Failure is { } failure) health.Monitor.Report(AgentServices.Capture, HealthStates.Down, "capture_failed", failure);
        else health.Monitor.Report(AgentServices.Capture, HealthStates.Ok);
        if (!screenSync.CaptureEnabled) health.Monitor.Report(AgentServices.Upload, HealthStates.Off);
        else if (services.Capture.Failing) health.Monitor.Report(AgentServices.Upload, HealthStates.Down, "upload_failed");
        else health.Monitor.Report(AgentServices.Upload, HealthStates.Ok);
    }

    async Task SyncOnceAsync(DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            var result = await api.SyncAsync(BuildPayload(now), ct).ConfigureAwait(false);
            if (result.Status == "revoked") { Revoked = true; services?.Live.Stop("revoked"); Publish("revoked", "Este computador foi desvinculado no CRM.", now); return; }
            AcknowledgeSent();
            policy = result.Policy; name = result.Name; monitoringAgent = result.MonitoringAgent; printAgent = result.PrintAgent;
            services?.Update.ClearHandledFlags();
            policyKnown = true;
            var received = result.Screen ?? ScreenSync.Off;
            // Sem monitoramento ativo nada de tela roda; a política de atualização vale sempre.
            screenSync = Collecting ? received : received with { LiveEnabled = false, CaptureEnabled = false, PendingSessions = Array.Empty<Guid>() };
            services?.Live.Reconcile(screenSync);
            lastSyncOk = now; failures = 0;
            health?.Monitor.Report(AgentServices.Server, HealthStates.Ok);
            nextSync = now.AddSeconds(policy.HeartbeatSeconds);
            Publish("online", Collecting ? "Conectado. Presença e inventário ativos conforme a política da empresa." : "Conectado. Monitoramento desativado pela empresa.", now);
        }
        catch (DeviceAuthException e)
        {
            failures++; nextSync = now.AddSeconds(Math.Min(300, 60 * (1 << Math.Min(failures - 1, 3))));
            health?.Monitor.Report(AgentServices.Server, HealthStates.Down, "not_authorized");
            log("auth: " + e.Message);
            Publish("auth-error", e.Message + " Peça um novo código no CRM se o problema continuar.", now);
        }
        // Qualquer falha (rede, resposta inesperada de um servidor em pane) só adia: o agente nunca encerra por isso.
        catch (Exception e) when (e is not OutOfMemoryException && !ct.IsCancellationRequested)
        {
            // Volta sozinho em no máximo 2 minutos depois que o servidor retorna.
            failures++; nextSync = now.AddSeconds(Math.Min(120, 15 * (1 << Math.Min(failures - 1, 3))));
            health?.Monitor.Report(AgentServices.Server, HealthStates.Down, "server_unreachable");
            log("sync: " + e.Message);
            Publish("offline", "Sem conexão com o CRM. Os dados ficam na fila local e serão enviados ao reconectar.", now);
        }
    }

    /// <summary>Capturas periódicas e atualização: rodam a cada amostra, não só no sincronismo, e só com a política vigente.</summary>
    async Task ScreenTickAsync(DateTimeOffset now, CancellationToken ct)
    {
        if (services is null) return;
        try
        {
            if (Collecting) await services.Capture.TickAsync(screenSync, wasLocked ?? false, ct).ConfigureAwait(false);
            // Só atualiza depois de conhecer a política da empresa (modo, janela, pausa): sem sincronismo ainda, nada é instalado.
            if (policyKnown)
            {
                var context = new UpdateContext(agentVersion, screenSync.Update, services.Live.Busy, services.UiOpen?.Invoke() ?? false, probe.IdleSeconds(), services.LocalUpdateMode?.Invoke());
                await services.Update.TickAsync(context, ct).ConfigureAwait(false);
            }
        }
        catch (DeviceAuthException) { /* o ciclo de sincronização trata e publica o erro de autorização */ }
        catch (Exception e) when (e is not OutOfMemoryException && !ct.IsCancellationRequested)
        {
            log("tela: " + e.Message);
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
        if (services is not null)
        {
            payload["update"] = services.Update.State.ToReport();
            if (services.Update.InstallRequestHandled) payload["update_ack"] = true;
            if (services.Update.CheckRequestHandled) payload["update_check_ack"] = true;
            if (services.Capabilities is not null) payload["capabilities"] = new JsonArray(services.Capabilities().Select(c => (JsonNode?)JsonValue.Create(c)).ToArray());
        }
        if (Collecting)
        {
            payload["windows_user"] = probe.WindowsUser;
            if (policy.PresenceEnabled) payload["state"] = liveState;
            if (services is not null)
            {
                payload["monitors"] = services.Screen.Monitors().Count;
                var telemetry = new JsonObject { ["queue"] = store.Count() };
                if (services.Telemetry is not null)
                    foreach (var (k, v) in services.Telemetry()) if (k is "cpu_pct" or "agent_cpu_pct" or "ram_mb" or "net_kbps") telemetry[k] = JsonSerializer.SerializeToNode(v);
                payload["telemetry"] = telemetry;
            }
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

    void Publish(string state, string message, DateTimeOffset now)
    {
        current = new AgentStatus(state, message, lastSyncOk, agentVersion, name, Collecting, store.Count(), now);
        publish(current);
    }

    public void CheckUpdates() => services?.Update.RequestCheck();
    public void ApproveUpdate() => services?.Update.Approve();
    /// <summary>A pessoa no computador encerra a transmissão ou o suporte (bandeja, aviso ou aplicativo).</summary>
    public void EndLive() => services?.Live.Stop("local_user");

    /// <summary>Foto do estado para a interface (diagnóstico, atualizações, módulos). Só números e textos curtos; nenhum segredo.</summary>
    public JsonObject Snapshot()
    {
        var snapshot = new JsonObject { ["version"] = agentVersion, ["revoked"] = Revoked };
        if (current is { } c)
            snapshot["status"] = new JsonObject
            {
                ["state"] = c.State, ["message"] = c.Message, ["last_sync"] = c.LastSyncUtc?.ToString("O"), ["name"] = c.WorkstationName,
                ["monitoring"] = c.MonitoringActive, ["pending"] = c.PendingEvents,
            };
        snapshot["modules"] = new JsonObject { ["print"] = printAgent, ["monitoring"] = monitoringAgent };
        if (services is null) return snapshot;
        var u = services.Update.State;
        var update = new JsonObject
        {
            ["phase"] = u.Wire, ["installed"] = u.Installed, ["target"] = u.Target, ["progress"] = u.Progress, ["downloaded"] = u.DownloadedBytes, ["total"] = u.TotalBytes,
            ["message"] = u.Message, ["checked_at"] = u.CheckedAt?.ToString("O"), ["mode"] = UpdateModes.Wire(u.Mode), ["channel"] = u.Channel,
            ["notes"] = new JsonArray(u.Notes.Select(n => (JsonNode?)JsonValue.Create(n)).ToArray()),
        };
        snapshot["update"] = update;
        var l = services.Live.Status;
        snapshot["live"] = new JsonObject { ["active"] = l.Active, ["viewer"] = l.Viewer, ["path"] = l.Path, ["fps"] = l.Fps, ["kbps"] = l.Kbps, ["width"] = l.Width, ["note"] = l.Note, ["encoder"] = l.Encoder, ["mode"] = l.Mode };
        snapshot["capture"] = new JsonObject { ["last_result"] = services.Capture.LastResult, ["last_at"] = services.Capture.LastCaptureAt?.ToString("O") };
        snapshot["screen"] = new JsonObject { ["live_enabled"] = screenSync.LiveEnabled, ["capture_enabled"] = screenSync.CaptureEnabled, ["backend"] = services.Screen.Backend };
        snapshot["monitors"] = new JsonArray(services.Screen.Monitors().Select(m => (JsonNode?)new JsonObject { ["index"] = m.Index, ["name"] = m.Name, ["width"] = m.Width, ["height"] = m.Height, ["primary"] = m.Primary }).ToArray());
        return snapshot;
    }

    public async Task RunAsync(CancellationToken ct)
    {
        store.Enqueue("agent_started", clock.Now);
        if (services?.Update.ResolvePreviousAttempt(agentVersion) is { } previous) store.Enqueue(previous.Type, clock.Now, previous.Note);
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
        services?.Live.Stop("agent_stopped");
        if (services is not null) await services.Live.WaitIdleAsync(TimeSpan.FromSeconds(6)).ConfigureAwait(false);
        if (!Revoked) { store.Enqueue("agent_stopped", clock.Now); Publish("stopped", "Agente parado.", clock.Now); }
    }
}
