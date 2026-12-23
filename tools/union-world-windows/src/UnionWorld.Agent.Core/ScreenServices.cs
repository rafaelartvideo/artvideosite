using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Core;

/// <summary>Recursos de tela e atualização acoplados ao agente (opcionais: os testes de presença rodam sem eles).</summary>
public sealed class ScreenServices
{
    public required LiveSessionManager Live { get; init; }
    public required CaptureScheduler Capture { get; init; }
    public required UpdateService Update { get; init; }
    public required IScreenCapture Screen { get; init; }
    /// <summary>cpu_pct e ram_mb do próprio agente e do computador (só números agregados).</summary>
    public Func<IReadOnlyDictionary<string, object>>? Telemetry { get; init; }
}
