using System.Diagnostics;
using System.Runtime.InteropServices;

namespace UnionWorld.Agent.Windows;

/// <summary>Uso agregado de CPU e memória do computador, e o consumo do próprio agente. Sem processos, janelas ou conteúdo.</summary>
public sealed class WindowsTelemetry
{
    [StructLayout(LayoutKind.Sequential)] struct FileTime { public uint Low, High; public ulong Value => ((ulong)High << 32) | Low; }
    [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out FileTime idle, out FileTime kernel, out FileTime user);
    ulong lastIdle, lastTotal;
    TimeSpan lastOwn; long lastAt;

    public IReadOnlyDictionary<string, object> Read()
    {
        var result = new Dictionary<string, object>();
        if (GetSystemTimes(out var idle, out var kernel, out var user))
        {
            var total = kernel.Value + user.Value;
            if (lastTotal != 0 && total > lastTotal)
            {
                var busy = 1.0 - (double)(idle.Value - lastIdle) / (total - lastTotal);
                result["cpu_pct"] = (int)Math.Clamp(Math.Round(busy * 100), 0, 100);
            }
            lastIdle = idle.Value; lastTotal = total;
        }
        using var self = Process.GetCurrentProcess();
        result["ram_mb"] = (int)(self.WorkingSet64 / (1024 * 1024));
        // Consumo do próprio agente, separado do uso total do computador.
        var now = Environment.TickCount64; var own = self.TotalProcessorTime;
        if (lastAt != 0 && now > lastAt)
            result["agent_cpu_pct"] = Math.Round(Math.Clamp((own - lastOwn).TotalMilliseconds / (now - lastAt) / Environment.ProcessorCount * 100, 0, 100), 1);
        lastOwn = own; lastAt = now;
        return result;
    }
}
