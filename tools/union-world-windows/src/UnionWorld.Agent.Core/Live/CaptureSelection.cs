namespace UnionWorld.Agent.Core.Live;

/// <summary>Mecanismos de captura aceitos na política da empresa. "auto" deixa o computador escolher.</summary>
public static class CaptureMechanisms
{
    public const string Auto = "auto", Wgc = "wgc", Dxgi = "dxgi", Gdi = "gdi";
    public static string Normalize(string? value) => value is Wgc or Dxgi or Gdi ? value : Auto;
}

/// <summary>Situação da captura sem borda do Windows Graphics Capture neste computador.</summary>
public enum BorderlessState
{
    /// <summary>O Windows não oferece a API (Windows 10) ou não a libera para este aplicativo.</summary>
    Unsupported,
    Allowed,
    /// <summary>A pessoa ou a política do computador negou. A borda fica, e não se troca de mecanismo para escapar dela.</summary>
    Denied,
    /// <summary>O Windows ainda não respondeu: a borda fica.</summary>
    Pending,
}

/// <summary>Ordem em que os mecanismos são tentados. Os seguintes ao primeiro são reserva quando ele falha.</summary>
public static class CaptureSelection
{
    public static IReadOnlyList<string> Order(string? preference, BorderlessState borderless) => CaptureMechanisms.Normalize(preference) switch
    {
        CaptureMechanisms.Wgc => new[] { CaptureMechanisms.Wgc, CaptureMechanisms.Dxgi, CaptureMechanisms.Gdi },
        CaptureMechanisms.Dxgi => new[] { CaptureMechanisms.Dxgi, CaptureMechanisms.Wgc, CaptureMechanisms.Gdi },
        CaptureMechanisms.Gdi => new[] { CaptureMechanisms.Gdi },
        // Automático: WGC quando pode ser sem borda; sem essa API (Windows 10), o DXGI, que não desenha borda.
        _ => borderless == BorderlessState.Unsupported
            ? new[] { CaptureMechanisms.Dxgi, CaptureMechanisms.Wgc, CaptureMechanisms.Gdi }
            : new[] { CaptureMechanisms.Wgc, CaptureMechanisms.Dxgi, CaptureMechanisms.Gdi },
    };
}

/// <summary>
/// Falhas seguidas de um mecanismo (por monitor). Depois do limite ele descansa por um tempo e é tentado de novo: uma falha passageira
/// (suspensão, troca de resolução, driver reiniciando) não o desliga até o agente reiniciar.
/// </summary>
public sealed class CaptureHealth
{
    readonly Func<DateTimeOffset> now;
    readonly Dictionary<string, (int Failures, DateTimeOffset Counted, DateTimeOffset Until)> state = new();
    public int Limit { get; init; } = 3;
    /// <summary>Falhas mais próximas que isto contam uma vez: a 30 quadros/s, três seriam só 100 ms de uma troca de resolução.</summary>
    public TimeSpan Spacing { get; init; } = TimeSpan.FromSeconds(1);
    public TimeSpan Cooldown { get; init; } = TimeSpan.FromMinutes(2);

    public CaptureHealth(Func<DateTimeOffset>? now = null) => this.now = now ?? (() => DateTimeOffset.UtcNow);

    public bool Usable(string key)
    {
        lock (state) return !state.TryGetValue(key, out var s) || now() >= s.Until;
    }

    /// <summary>Verdadeiro quando esta falha fez o mecanismo entrar em descanso.</summary>
    public bool Failed(string key)
    {
        lock (state)
        {
            var at = now();
            var known = state.TryGetValue(key, out var s);
            if (known && at - s.Counted < Spacing) return false;
            var failures = (known ? s.Failures : 0) + 1;
            var tripped = failures >= Limit;
            state[key] = (tripped ? 0 : failures, at, tripped ? at + Cooldown : DateTimeOffset.MinValue);
            return tripped;
        }
    }

    public void Succeeded(string key) { lock (state) state.Remove(key); }
    public void Reset() { lock (state) state.Clear(); }
}
