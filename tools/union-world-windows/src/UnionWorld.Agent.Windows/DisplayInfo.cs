using System.Runtime.InteropServices;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>Monitores em pixels físicos (o agente é PerMonitorV2), com posição, escala (DPI), taxa de atualização e principal.</summary>
static class DisplayInfo
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DevMode
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        public ushort SpecVersion, DriverVersion, Size, DriverExtra;
        public uint Fields;
        public int PositionX, PositionY;
        public uint DisplayOrientation, DisplayFixedOutput;
        public short Color, Duplex, YResolution, TTOption, Collate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
        public ushort LogPixels;
        public uint BitsPerPel, PelsWidth, PelsHeight, DisplayFlags, DisplayFrequency;
        public uint IcmMethod, IcmIntent, MediaType, DitherType, Reserved1, Reserved2, PanningWidth, PanningHeight;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string device, int mode, ref DevMode settings);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(System.Drawing.Point point, uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);

    public static IReadOnlyList<MonitorInfo> Monitors() => Screen.AllScreens.Select((s, i) =>
    {
        var dpi = 96; var hz = 0;
        try
        {
            var monitor = MonitorFromPoint(new System.Drawing.Point(s.Bounds.Left + s.Bounds.Width / 2, s.Bounds.Top + s.Bounds.Height / 2), 2);
            if (GetDpiForMonitor(monitor, 0, out var x, out _) == 0) dpi = (int)x;
            var mode = new DevMode { Size = (ushort)Marshal.SizeOf<DevMode>() };
            if (EnumDisplaySettings(s.DeviceName, -1 /* atual */, ref mode)) hz = (int)mode.DisplayFrequency;
        }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException) { }
        return new MonitorInfo(i, s.DeviceName.TrimStart('\\', '.'), s.Bounds.Width, s.Bounds.Height, s.Primary, s.Bounds.Left, s.Bounds.Top, dpi, hz);
    }).ToList();
}
