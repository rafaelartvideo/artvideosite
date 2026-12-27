using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura principal: Windows Graphics Capture (WGC) com queda automática para GDI. Cada monitor tem uma sessão WGC aberta só enquanto
/// é usada (transmissão ou captura agendada); passados alguns segundos sem uso ela é encerrada, então nada é capturado em segundo plano
/// sem visualizador nem captura autorizada. Se o WGC falhar repetidamente (sem suporte, sem GPU), o GDI assume e o diagnóstico mostra isso.
/// </summary>
public sealed class ScreenCaptureService : IScreenCapture, IDisposable
{
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);

    static readonly ImageCodecInfo Jpeg = ImageCodecInfo.GetImageEncoders().First(e => e.FormatID == ImageFormat.Jpeg.Guid);
    readonly GdiScreenCapture gdi = new();
    readonly Dictionary<int, WgcMonitorSession> sessions = new();
    readonly Dictionary<int, byte[]> fingerprints = new();
    readonly object gate = new();
    readonly System.Threading.Timer idleTimer;
    readonly Action<string> log;
    int wgcFailures;
    public TimeSpan IdleAfter { get; init; } = TimeSpan.FromSeconds(6);
    public bool ForceGdi { get; init; }

    public ScreenCaptureService(Action<string>? log = null)
    {
        this.log = log ?? (_ => { });
        idleTimer = new System.Threading.Timer(_ => ReleaseIdle(), null, TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(3));
    }

    bool WgcUsable => !ForceGdi && wgcFailures < 3;
    public string Backend => LastBackend != "nenhum" ? LastBackend : WgcUsable ? "wgc" : "gdi";
    /// <summary>Mecanismo que realmente produziu o último quadro (o WGC pode ter caído para o GDI naquele quadro).</summary>
    public string LastBackend { get; private set; } = "nenhum";
    public int ActiveSessions { get { lock (gate) return sessions.Count; } }

    public IReadOnlyList<MonitorInfo> Monitors() => gdi.Monitors();

    static bool DesktopAccessible()
    {
        var desktop = OpenInputDesktop(0, false, 0x0100);
        if (desktop == IntPtr.Zero) return false;
        CloseDesktop(desktop);
        return true;
    }

    public RawFrame? CaptureRaw(int monitorIndex, int maxWidth)
    {
        var screens = Screen.AllScreens;
        if (monitorIndex < 0 || monitorIndex >= screens.Length) return null;
        if (!DesktopAccessible()) { Release(); return null; } // sessão bloqueada, UAC ou tela segura: nada é capturado
        if (!WgcUsable) { LastBackend = "gdi"; return gdi.CaptureRaw(monitorIndex, maxWidth); }
        try
        {
            WgcMonitorSession session;
            lock (gate)
            {
                if (sessions.TryGetValue(monitorIndex, out var existing) && existing.IsClosed) { existing.Dispose(); sessions.Remove(monitorIndex); }
                if (!sessions.TryGetValue(monitorIndex, out session!)) sessions[monitorIndex] = session = new WgcMonitorSession(screens[monitorIndex].Bounds);
            }
            var frame = session.Read(maxWidth, TimeSpan.FromMilliseconds(1500));
            if (frame is not null) { wgcFailures = 0; LastBackend = "wgc"; }
            return frame;
        }
        catch (Exception e)
        {
            // WGC indisponível agora: usa o GDI neste quadro; três falhas seguidas desligam o WGC até reiniciar o agente.
            wgcFailures++; log("captura: WGC falhou (" + e.GetType().Name + ": " + e.Message + "); usando GDI");
            DropSession(monitorIndex);
            LastBackend = "gdi";
            return gdi.CaptureRaw(monitorIndex, maxWidth);
        }
    }

    public bool CaptureInto(int monitorIndex, int maxWidth, VideoFrame target, out bool changed)
    {
        changed = false;
        var screens = Screen.AllScreens;
        if (monitorIndex < 0 || monitorIndex >= screens.Length) return false;
        if (!DesktopAccessible()) { Release(); return false; }
        if (!WgcUsable) { LastBackend = "gdi"; return gdi.CaptureInto(monitorIndex, maxWidth, target, out changed); }
        try
        {
            WgcMonitorSession session;
            lock (gate)
            {
                if (sessions.TryGetValue(monitorIndex, out var existing) && existing.IsClosed) { existing.Dispose(); sessions.Remove(monitorIndex); }
                if (!sessions.TryGetValue(monitorIndex, out session!)) sessions[monitorIndex] = session = new WgcMonitorSession(screens[monitorIndex].Bounds);
            }
            var ok = session.ReadInto(maxWidth, TimeSpan.FromMilliseconds(1500), target, out changed);
            if (ok) { wgcFailures = 0; LastBackend = "wgc"; }
            return ok;
        }
        catch (Exception e)
        {
            wgcFailures++; log("captura: WGC falhou (" + e.GetType().Name + ": " + e.Message + "); usando GDI");
            DropSession(monitorIndex);
            LastBackend = "gdi";
            return gdi.CaptureInto(monitorIndex, maxWidth, target, out changed);
        }
    }

    public ScreenFrame? Capture(int monitorIndex, int maxWidth, int quality)
    {
        var raw = CaptureRaw(monitorIndex, maxWidth);
        if (raw is null) return null;
        var changed = HasChanged(monitorIndex, raw);
        try
        {
            var handle = GCHandle.Alloc(raw.Bgra, GCHandleType.Pinned);
            try
            {
                using var bitmap = new Bitmap(raw.Width, raw.Height, raw.Width * 4, PixelFormat.Format32bppRgb, handle.AddrOfPinnedObject());
                using var stream = new MemoryStream(64 * 1024);
                using var parameters = new EncoderParameters(1);
                parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Clamp(quality, 20, 95));
                bitmap.Save(stream, Jpeg, parameters);
                return new ScreenFrame(stream.ToArray(), raw.Width, raw.Height, changed);
            }
            finally { handle.Free(); }
        }
        catch (Exception e) when (e is ExternalException or ArgumentException or InvalidOperationException) { return null; }
    }

    /// <summary>Compara uma grade 32x18 em tons de cinza com a anterior: tela parada não gera capturas novas.</summary>
    bool HasChanged(int monitor, RawFrame frame)
    {
        var data = new byte[32 * 18];
        for (var y = 0; y < 18; y++) for (var x = 0; x < 32; x++)
        {
            var i = ((y * frame.Height / 18) * frame.Width + (x * frame.Width / 32)) * 4;
            data[y * 32 + x] = (byte)((frame.Bgra[i + 2] * 30 + frame.Bgra[i + 1] * 59 + frame.Bgra[i] * 11) / 100);
        }
        var changed = true;
        if (fingerprints.TryGetValue(monitor, out var previous))
        {
            var diff = 0; for (var i = 0; i < data.Length; i++) diff += Math.Abs(data[i] - previous[i]);
            changed = diff > 40;
        }
        if (changed) fingerprints[monitor] = data;
        return changed;
    }

    void DropSession(int index)
    {
        lock (gate) { if (sessions.Remove(index, out var s)) s.Dispose(); }
    }

    void ReleaseIdle()
    {
        lock (gate)
        {
            foreach (var key in sessions.Where(p => p.Value.IsClosed || DateTime.UtcNow - p.Value.LastUse > IdleAfter).Select(p => p.Key).ToList())
            { sessions[key].Dispose(); sessions.Remove(key); }
        }
    }

    public void Release()
    {
        lock (gate) { foreach (var s in sessions.Values) s.Dispose(); sessions.Clear(); fingerprints.Clear(); }
    }

    public void Dispose() { idleTimer.Dispose(); Release(); }
}
