using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Core;

/// <summary>
/// Capturas periódicas, independentes da transmissão. Só captura quando a empresa autorizou, a sessão do Windows está
/// desbloqueada e o servidor aceita (horário, cota, intervalo). Nunca guarda nada localmente.
/// </summary>
public sealed class CaptureScheduler
{
    readonly IDeviceGateway gateway;
    readonly IScreenCapture screen;
    readonly IClock clock;
    readonly Action<string> log;
    DateTimeOffset nextDue = DateTimeOffset.MinValue;
    DateTimeOffset lastUploaded = DateTimeOffset.MinValue;
    int failures;
    bool wasEnabled;

    public string? LastResult { get; private set; }
    public DateTimeOffset? LastCaptureAt { get; private set; }
    /// <summary>A última tentativa de envio não chegou ao servidor.</summary>
    public bool Failing => failures > 0;
    public const int MaxBytes = 650_000;

    public CaptureScheduler(IDeviceGateway gateway, IScreenCapture screen, IClock clock, Action<string>? log = null)
    {
        this.gateway = gateway; this.screen = screen; this.clock = clock; this.log = log ?? (_ => { });
    }

    public async Task TickAsync(ScreenSync policy, bool sessionLocked, CancellationToken ct)
    {
        var now = clock.Now;
        if (!policy.CaptureEnabled) { wasEnabled = false; failures = 0; LastResult = "Capturas desativadas pela empresa."; return; }
        if (!wasEnabled) { wasEnabled = true; nextDue = now + TimeSpan.FromSeconds(Random.Shared.Next(5, 30)); }
        if (now < nextDue) return;
        if (sessionLocked) { LastResult = "Sessão bloqueada: sem captura."; nextDue = now + TimeSpan.FromSeconds(30); return; }
        var interval = TimeSpan.FromSeconds(policy.CaptureIntervalSeconds);
        try
        {
            var monitors = screen.Monitors();
            var anyAccepted = false; string? deferReason = null;
            foreach (var monitor in monitors.Take(4))
            {
                var quality = policy.CaptureQuality; ScreenFrame? frame = null;
                for (var attempt = 0; attempt < 3; attempt++)
                {
                    frame = await Task.Run(() => screen.Capture(monitor.Index, policy.CaptureMaxWidth, quality), ct).ConfigureAwait(false);
                    if (frame is null || frame.Jpeg.Length <= MaxBytes) break;
                    quality = Math.Max(25, quality - 15);
                }
                if (frame is null || frame.Jpeg.Length > MaxBytes || frame.Jpeg.Length < 1000) { LastResult = "Tela indisponível para captura."; continue; }
                if (!frame.Changed && now - lastUploaded < TimeSpan.FromMinutes(30)) { anyAccepted = true; continue; } // tela parada: poupa banda e armazenamento
                var meta = new JsonObject { ["monitor"] = monitor.Index, ["width"] = frame.Width, ["height"] = frame.Height, ["taken_at"] = clock.Now.ToString("O") };
                var response = await gateway.UploadCaptureAsync(frame.Jpeg, meta, ct).ConfigureAwait(false);
                if (response?["ok"] is JsonValue ok && ok.TryGetValue<bool>(out var accepted) && accepted)
                {
                    anyAccepted = true; lastUploaded = clock.Now; LastCaptureAt = lastUploaded; LastResult = "Última captura enviada.";
                }
                else
                {
                    deferReason = response.Str("reason") ?? "denied";
                    LastResult = "Captura não aceita: " + deferReason;
                    if (deferReason is not "too_soon" and not "busy") break;
                }
            }
            failures = 0;
            nextDue = now + deferReason switch
            {
                "storage_limit" => TimeSpan.FromMinutes(15),
                "outside_schedule" or "disabled" => TimeSpan.FromMinutes(5),
                "busy" => TimeSpan.FromSeconds(60),
                "too_soon" => interval / 2,
                _ => anyAccepted || deferReason is null ? interval : TimeSpan.FromMinutes(2),
            };
        }
        catch (DeviceAuthException) { throw; }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException)
        {
            if (ct.IsCancellationRequested) throw;
            failures++; nextDue = now + TimeSpan.FromSeconds(Math.Min(300, 60 * (1 << Math.Min(failures - 1, 3))));
            LastResult = "Sem conexão para enviar capturas."; log("captura: " + e.Message);
        }
    }
}
