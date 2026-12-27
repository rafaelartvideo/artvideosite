using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Core;

/// <summary>Recursos de tela e atualização acoplados ao agente (opcionais: os testes de presença rodam sem eles).</summary>
public sealed class ScreenServices
{
    public required LiveSessionManager Live { get; init; }
    public required CaptureScheduler Capture { get; init; }
    public required UpdateService Update { get; init; }
    public required IScreenCapture Screen { get; init; }
    /// <summary>A janela do aplicativo está aberta (a atualização automática espera o usuário terminar).</summary>
    public Func<bool>? UiOpen { get; init; }
    /// <summary>Preferência local de atualização do usuário; só pode restringir o que a empresa definiu.</summary>
    public Func<UnionWorld.Agent.Core.Update.UpdateMode?>? LocalUpdateMode { get; init; }
    /// <summary>cpu_pct e ram_mb do próprio agente e do computador (só números agregados).</summary>
    public Func<IReadOnlyDictionary<string, object>>? Telemetry { get; init; }
    /// <summary>Recursos que este computador realmente oferece (h264, h264_hw, remote, notices, fps60); o CRM só pede o que for declarado.</summary>
    public Func<IReadOnlyList<string>>? Capabilities { get; init; }
}
