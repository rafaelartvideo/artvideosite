using System.Runtime.InteropServices;

namespace UnionWorld.Agent.Core.Live;

/// <summary>
/// Espera com precisão de milissegundos para o ritmo dos quadros. Task.Delay usa o relógio de ~15,6 ms do Windows, o que sozinho limitaria
/// a transmissão bem abaixo de 60 quadros; aqui usa-se um temporizador de alta resolução (Windows 10 1803+), sem mudar o relógio do sistema.
/// </summary>
public sealed class PreciseDelay : IDisposable
{
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateWaitableTimerExW(IntPtr attributes, IntPtr name, uint flags, uint access);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetWaitableTimer(IntPtr timer, ref long dueTime, int period, IntPtr completion, IntPtr arg, bool resume);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    IntPtr timer;
    public PreciseDelay()
    {
        if (OperatingSystem.IsWindows()) timer = CreateWaitableTimerExW(IntPtr.Zero, IntPtr.Zero, 0x2 /* HIGH_RESOLUTION */, 0x1F0003);
    }

    public void Wait(TimeSpan duration)
    {
        if (duration <= TimeSpan.Zero) return;
        if (timer != IntPtr.Zero)
        {
            var due = -duration.Ticks;
            if (SetWaitableTimer(timer, ref due, 0, IntPtr.Zero, IntPtr.Zero, false)) { WaitForSingleObject(timer, (uint)duration.TotalMilliseconds + 100); return; }
        }
        Thread.Sleep(duration);
    }

    public void Dispose() { if (timer != IntPtr.Zero) CloseHandle(timer); timer = IntPtr.Zero; }
}
