using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Health;

namespace UnionWorld.Agent.Core.Live;

/// <summary>
/// Canal de controle do computador (wsdev:&lt;id&gt;): recebe do banco o aviso imediato de nova transmissão, de encerramento
/// e de impressão. O sincronismo periódico continua sendo a fonte de verdade, mas sem este canal o computador demora a
/// responder: por isso o estado dele é acompanhado, inclusive com uma verificação de ponta a ponta (o banco devolve um aviso
/// de teste), já que o canal pode parecer aberto e não entregar nada.
/// </summary>
public sealed class ControlChannel
{
    readonly IRealtimeConnection realtime;
    readonly string workstationId;
    readonly Action<string> log;
    readonly HealthMonitor? health;
    readonly IClock clock;
    readonly object gate = new();
    bool joined, probeLost;
    int misses;
    string? expected;
    DateTimeOffset expectedUntil = DateTimeOffset.MaxValue, nextProbe = DateTimeOffset.MinValue, lastReconnect = DateTimeOffset.MinValue;

    public TimeSpan ProbeWait { get; init; } = TimeSpan.FromSeconds(45);
    public TimeSpan ProbeInterval { get; init; } = TimeSpan.FromMinutes(5);
    public TimeSpan ProbeRetry { get; init; } = TimeSpan.FromSeconds(60);
    public TimeSpan ReconnectSpacing { get; init; } = TimeSpan.FromMinutes(5);
    /// <summary>Primeira espera depois de uma entrada que falhou; dobra até 60 s.</summary>
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromSeconds(5);

    public event Action<Guid>? LiveRequested;
    public event Action<Guid>? LiveEnded;
    public event Action? PrintRequested;

    public ControlChannel(IRealtimeConnection realtime, string workstationId, Action<string>? log = null, HealthMonitor? health = null, IClock? clock = null)
    {
        this.realtime = realtime; this.workstationId = workstationId; this.log = log ?? (_ => { });
        this.health = health; this.clock = clock ?? new SystemClock();
    }

    public async Task RunAsync(CancellationToken ct)
    {
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var channel = await realtime.JoinAsync("wsdev:" + workstationId, ct).ConfigureAwait(false);
                channel.Broadcast += OnBroadcast;
                channel.JoinedChanged += OnJoined;
                OnJoined(channel.Joined);
                failures = 0;
                // Mantém o canal; se ele cair (conexão, erro ou fechamento pelo servidor) o cliente Realtime reentra sozinho.
                await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                failures++; log("controle: " + e.Message);
                OnJoined(false);
                try { await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(60_000, RetryDelay.TotalMilliseconds * (1 << Math.Min(failures - 1, 4)))), ct).ConfigureAwait(false); }
                catch (OperationCanceledException) { return; }
            }
        }
    }

    void OnBroadcast(string name, JsonObject payload)
    {
        if (name == "print_wake") { PrintRequested?.Invoke(); return; }
        if (name == "probe") { Confirm(payload.Str("nonce")); return; }
        if (!Guid.TryParse(payload.Str("session"), out var id)) return;
        if (name == "live_request") LiveRequested?.Invoke(id);
        else if (name == "live_end") LiveEnded?.Invoke(id);
    }

    void OnJoined(bool value)
    {
        lock (gate)
        {
            joined = value;
            expected = null;
            if (!value) health?.Report(AgentServices.Control, HealthStates.Down, "channel_lost");
            else
            {
                nextProbe = DateTimeOffset.MinValue; // confirma a entrega logo depois de entrar
                // Depois de um aviso perdido, só outro aviso entregue devolve o canal ao normal.
                if (probeLost) health?.Report(AgentServices.Control, HealthStates.Down, "probe_lost");
                else health?.Report(AgentServices.Control, HealthStates.Ok);
            }
        }
    }

    /// <summary>Código do próximo aviso de teste a pedir ao servidor, ou nulo quando não é hora. Guardado antes do pedido: a resposta pode chegar antes.</summary>
    public string? BeginProbe()
    {
        lock (gate)
        {
            if (!joined || expected is not null || clock.Now < nextProbe) return null;
            expectedUntil = DateTimeOffset.MaxValue;
            return expected = Guid.NewGuid().ToString("N");
        }
    }

    /// <summary>O servidor respondeu ao pedido. Sem envio (servidor antigo ou falha na chamada) não há o que esperar.</summary>
    public void ProbeSent(bool sent)
    {
        lock (gate)
        {
            if (expected is null) return;
            if (sent) expectedUntil = clock.Now + ProbeWait;
            else { expected = null; nextProbe = clock.Now + ProbeRetry; }
        }
    }

    void Confirm(string? nonce)
    {
        lock (gate)
        {
            if (nonce is null || nonce != expected) return;
            expected = null; probeLost = false; misses = 0;
            nextProbe = clock.Now + ProbeInterval;
            if (joined) health?.Report(AgentServices.Control, HealthStates.Ok);
        }
    }

    /// <summary>Aviso de teste que não chegou no prazo: o computador não está recebendo os avisos do banco.</summary>
    public void CheckProbe()
    {
        var reconnect = false;
        lock (gate)
        {
            var now = clock.Now;
            if (expected is null || now <= expectedUntil) return;
            expected = null;
            // Uma mensagem perdida isolada não derruba o estado: confirma com outra antes.
            if (++misses < 2) { nextProbe = now; return; }
            probeLost = true; nextProbe = now + ProbeRetry;
            health?.Report(AgentServices.Control, HealthStates.Down, "probe_lost");
            if (now - lastReconnect >= ReconnectSpacing) { lastReconnect = now; reconnect = true; }
        }
        if (reconnect) realtime.Reconnect("aviso de teste não entregue");
    }
}
