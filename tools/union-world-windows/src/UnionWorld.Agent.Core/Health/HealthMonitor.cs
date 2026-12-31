using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Health;

/// <summary>Serviços do agente acompanhados um a um. "server" é o sincronismo com o CRM: só gera histórico (o CRM já sabe quem está no ar).</summary>
public static class AgentServices
{
    public const string Server = "server", Control = "control", Print = "print", Capture = "capture", Upload = "upload";
}

public static class HealthStates
{
    public const string Ok = "ok", Down = "down", Off = "off";
}

public sealed record ServiceHealth(string State, string? Reason, string? Detail, DateTimeOffset Since);

/// <summary>Queda ("lost") ou recuperação ("restored", com o tempo fora em segundos) de um serviço.</summary>
public sealed record ConnectivityEvent(long Id, string Service, string Type, DateTimeOffset At, string? Reason, int? Seconds);

/// <summary>Histórico local de quedas e recuperações: sobrevive à indisponibilidade e é enviado quando o servidor volta.</summary>
public interface IConnectivityStore
{
    void AddConnectivity(string service, string type, DateTimeOffset at, string? reason, int? seconds);
    IReadOnlyList<ConnectivityEvent> PeekConnectivity(int max);
    void AcknowledgeConnectivity(IEnumerable<long> ids);
}

/// <summary>Estado atual de cada serviço. Os serviços informam; as transições viram histórico. Seguro entre threads.</summary>
public sealed class HealthMonitor(IClock clock, IConnectivityStore? store = null, Action<string>? log = null)
{
    readonly object gate = new();
    readonly Dictionary<string, ServiceHealth> services = new();

    /// <summary>Muda a cada estado ou motivo novo: quem envia a saúde ao CRM usa para não esperar o próximo ciclo.</summary>
    public long Version { get; private set; }

    public void Report(string service, string state, string? reason = null, string? detail = null)
    {
        lock (gate)
        {
            var now = clock.Now;
            services.TryGetValue(service, out var prior);
            if (prior is not null && prior.State == state && prior.Reason == reason)
            {
                if (prior.Detail != detail) { services[service] = prior with { Detail = detail }; Version++; }
                return;
            }
            var wasDown = prior?.State == HealthStates.Down;
            var since = prior is not null && prior.State == state ? prior.Since : now;
            services[service] = new ServiceHealth(state, reason, detail, since);
            Version++;
            if (state == HealthStates.Down && !wasDown)
            {
                log?.Invoke($"saúde: {service} indisponível ({reason ?? "sem motivo"})");
                Record(service, "lost", now, reason, null);
            }
            // Sair de "down" encerra a queda, mesmo voltando como "off" (computador sem impressora, função desligada).
            else if (state != HealthStates.Down && wasDown)
            {
                var seconds = (int)Math.Max(0, (now - prior!.Since).TotalSeconds);
                log?.Invoke($"saúde: {service} recuperado após {seconds} s");
                Record(service, "restored", now, prior.Reason, seconds);
            }
        }
    }

    void Record(string service, string type, DateTimeOffset at, string? reason, int? seconds)
    {
        // O histórico nunca pode derrubar o serviço que o informou.
        try { store?.AddConnectivity(service, type, at, reason, seconds); }
        catch (Exception e) when (e is not OutOfMemoryException) { log?.Invoke("saúde: histórico não gravado (" + e.GetType().Name + ")"); }
    }

    public ServiceHealth? Get(string service) { lock (gate) return services.GetValueOrDefault(service); }

    /// <summary>Bloco enviado ao CRM: sem o sincronismo, que o servidor já enxerga.</summary>
    public JsonObject Snapshot()
    {
        var result = new JsonObject();
        lock (gate)
            foreach (var (name, health) in services)
            {
                if (name == AgentServices.Server) continue;
                var entry = new JsonObject { ["s"] = health.State, ["since"] = health.Since.ToString("O") };
                if (health.Reason is not null) entry["r"] = health.Reason;
                if (health.Detail is not null) entry["d"] = LogRedactor.Clean(health.Detail, 160);
                result[name] = entry;
            }
        return result;
    }
}
