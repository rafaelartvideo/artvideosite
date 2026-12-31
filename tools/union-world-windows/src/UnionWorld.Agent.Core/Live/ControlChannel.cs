namespace UnionWorld.Agent.Core.Live;

/// <summary>
/// Canal de controle do computador (wsdev:&lt;id&gt;): recebe do banco o aviso imediato de nova transmissão e de
/// encerramento. É só um atalho de latência; o sincronismo periódico continua sendo a fonte de verdade.
/// </summary>
public sealed class ControlChannel
{
    readonly IRealtimeConnection realtime;
    readonly string workstationId;
    readonly Action<string> log;

    public event Action<Guid>? LiveRequested;
    public event Action<Guid>? LiveEnded;
    public event Action? PrintRequested;

    public ControlChannel(IRealtimeConnection realtime, string workstationId, Action<string>? log = null)
    {
        this.realtime = realtime; this.workstationId = workstationId; this.log = log ?? (_ => { });
    }

    public async Task RunAsync(CancellationToken ct)
    {
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var channel = await realtime.JoinAsync("wsdev:" + workstationId, ct).ConfigureAwait(false);
                channel.Broadcast += (name, payload) =>
                {
                    if (name == "print_wake") { PrintRequested?.Invoke(); return; }
                    if (!Guid.TryParse(payload.Str("session"), out var id)) return;
                    if (name == "live_request") LiveRequested?.Invoke(id);
                    else if (name == "live_end") LiveEnded?.Invoke(id);
                };
                failures = 0;
                // Mantém o canal; se ele cair (conexão, erro ou fechamento pelo servidor) o cliente Realtime reentra sozinho.
                await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                failures++; log("controle: " + e.Message);
                try { await Task.Delay(TimeSpan.FromSeconds(Math.Min(120, 5 * (1 << Math.Min(failures, 5)))), ct).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
            }
        }
    }
}

