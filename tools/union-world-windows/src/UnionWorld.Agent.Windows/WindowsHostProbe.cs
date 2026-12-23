using System.Diagnostics;
using System.Runtime.InteropServices;
using UnionWorld.Agent.Core;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Leituras nativas do Windows na sessão interativa do usuário. Não instala hooks de teclado/mouse, não lê
/// título de janela e não captura tela: só o tempo desde a última entrada, o estado de bloqueio e o nome do processo.
/// </summary>
public sealed class WindowsHostProbe : IHostProbe
{
    [StructLayout(LayoutKind.Sequential)] struct LastInputInfo { public uint Size; public uint Time; }
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus
    {
        public uint Length, MemoryLoad; public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual, AvailExtendedVirtual;
    }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInputInfo info);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

    public string Hostname => Environment.MachineName;
    public string OsDescription => System.Runtime.InteropServices.RuntimeInformation.OSDescription;
    public string WindowsUser => Environment.UserName;

    /// <summary>Com a tela de bloqueio ativa a área de trabalho de entrada é a protegida e não pode ser aberta.</summary>
    public bool IsSessionLocked()
    {
        var desktop = OpenInputDesktop(0, false, 0x0100 /* DESKTOP_SWITCHDESKTOP */);
        if (desktop == IntPtr.Zero) return true;
        CloseDesktop(desktop);
        return false;
    }

    public int IdleSeconds()
    {
        var info = new LastInputInfo { Size = (uint)Marshal.SizeOf<LastInputInfo>() };
        if (!GetLastInputInfo(ref info)) return 0;
        return (int)Math.Min(((uint)Environment.TickCount - info.Time) / 1000u, int.MaxValue);
    }

    public string? ForegroundProcessName()
    {
        try
        {
            var window = GetForegroundWindow();
            if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out var pid) == 0) return null;
            using var process = Process.GetProcessById((int)pid);
            return process.ProcessName;
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { return null; }
    }

    public IReadOnlyDictionary<string, object> Inventory()
    {
        var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        var ram = GlobalMemoryStatusEx(ref memory) ? Math.Round(memory.TotalPhys / 1024d / 1024d / 1024d, 1) : 0d;
        var data = new Dictionary<string, object>
        {
            ["os"] = OsDescription, ["architecture"] = RuntimeInformation.OSArchitecture.ToString(),
            ["processors"] = Environment.ProcessorCount, ["ram_gb"] = ram, ["machine"] = Environment.MachineName,
        };
        try
        {
            var system = new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory)!);
            data["system_disk_gb"] = Math.Round(system.TotalSize / 1024d / 1024d / 1024d, 0);
            data["system_disk_free_gb"] = Math.Round(system.AvailableFreeSpace / 1024d / 1024d / 1024d, 0);
        }
        catch (IOException) { }
        return data;
    }
}
