using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura de tela do agente, independente do mecanismo. Escolhe entre Windows Graphics Capture, DXGI e GDI conforme a política, passa para
/// o próximo quando um falha e faz aqui, uma única vez, a redução e a conversão. A fonte de cada monitor só existe enquanto é usada: passados
/// alguns segundos sem consumo ela é encerrada, então nada é capturado sem visualizador nem captura autorizada.
/// </summary>
public sealed class ScreenCaptureService : IScreenCapture, IDisposable
{
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);

    /// <summary>O que já foi entregue de um monitor; o cadeado serializa captura, leitura e encerramento da fonte.</summary>
    sealed class Slot
    {
        public IMonitorSource? Source;
        public DateTime LastUse;
        public long Into; public int IntoWidth = -1;
        public long Raw; public int RawWidth = -1; public RawFrame? Cache;
    }

    static readonly ImageCodecInfo Jpeg = ImageCodecInfo.GetImageEncoders().First(e => e.FormatID == ImageFormat.Jpeg.Guid);
    static readonly TimeSpan FirstFrameWait = TimeSpan.FromMilliseconds(1500);
    readonly Dictionary<int, Slot> slots = new();
    readonly Dictionary<int, byte[]> fingerprints = new();
    readonly CaptureHealth health = new();
    readonly object gate = new();
    readonly System.Threading.Timer idleTimer;
    readonly Action<string> log;
    volatile string preference = CaptureMechanisms.Auto;
    volatile string? used;
    volatile bool border;
    public TimeSpan IdleAfter { get; init; } = TimeSpan.FromSeconds(6);

    public ScreenCaptureService(Action<string>? log = null)
    {
        this.log = log ?? (_ => { });
        idleTimer = new System.Threading.Timer(_ => ReleaseIdle(), null, TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(3));
    }

    public string Preference => preference;
    public string Backend => used ?? Order()[0];
    public bool? SystemBorder => used is null ? null : border;
    /// <summary>Sessões de captura do sistema abertas (o GDI não mantém nenhuma).</summary>
    public int ActiveSessions { get { lock (gate) return slots.Values.Count(s => s.Source is { Backend: not CaptureMechanisms.Gdi }); } }

    public void Prefer(string mechanism)
    {
        var next = CaptureMechanisms.Normalize(mechanism);
        if (next == preference) return;
        preference = next; used = null;
        health.Reset(); // a escolha mudou: tudo pode ser tentado de novo
    }

    IReadOnlyList<string> Order() => CaptureSelection.Order(preference, preference == CaptureMechanisms.Auto ? BorderlessCapture.Query(TimeSpan.FromSeconds(1)) : BorderlessState.Pending);

    public IReadOnlyList<MonitorInfo> Monitors() => DisplayInfo.Monitors();

    static bool DesktopAccessible()
    {
        var desktop = OpenInputDesktop(0, false, 0x0100);
        if (desktop == IntPtr.Zero) return false;
        CloseDesktop(desktop);
        return true;
    }

    /// <summary>Executa <paramref name="use"/> com a fonte do monitor atualizada. Falso quando nenhum mecanismo entrega imagem.</summary>
    bool With(int monitorIndex, Action<Slot, IMonitorSource> use)
    {
        var screens = Screen.AllScreens;
        if (monitorIndex < 0 || monitorIndex >= screens.Length) return false;
        if (!DesktopAccessible()) { Release(); return false; } // sessão bloqueada, UAC ou tela segura: nada é capturado
        var screen = screens[monitorIndex];
        Slot slot;
        lock (gate) { if (!slots.TryGetValue(monitorIndex, out slot!)) slots[monitorIndex] = slot = new Slot(); }
        lock (slot)
        {
            slot.LastUse = DateTime.UtcNow;
            foreach (var backend in Order())
            {
                var key = backend + ":" + monitorIndex;
                // O GDI é a última porta: não descansa.
                if (backend != CaptureMechanisms.Gdi && !health.Usable(key)) continue;
                try
                {
                    // Uma segunda tentativa recria a fonte quando o acesso foi perdido (troca de resolução, tela cheia, volta da suspensão).
                    for (var attempt = 0; attempt < 2; attempt++)
                    {
                        if (slot.Source is { } open && (open.Backend != backend || open.Bounds != screen.Bounds)) Drop(slot);
                        slot.Source ??= Create(backend, screen);
                        var update = slot.Source.Update(FirstFrameWait);
                        if (update == SourceUpdate.Frame)
                        {
                            use(slot, slot.Source);
                            health.Succeeded(key);
                            used = backend; border = slot.Source.SystemBorder;
                            return true;
                        }
                        Drop(slot);
                        if (update == SourceUpdate.NoImage) break;
                    }
                    Failure(key, backend, "sem imagem");
                }
                catch (Exception e) when (e is not OutOfMemoryException)
                {
                    Drop(slot);
                    Failure(key, backend, e.GetType().Name + ": " + e.Message);
                }
            }
            return false;
        }
    }

    void Failure(string key, string backend, string why)
    {
        if (health.Failed(key)) log($"captura: {backend} falhou várias vezes ({why}); usando outro mecanismo por {health.Cooldown.TotalMinutes:F0} min");
    }

    static IMonitorSource Create(string backend, Screen screen) => backend switch
    {
        CaptureMechanisms.Wgc => new WgcMonitorSource(screen.Bounds),
        CaptureMechanisms.Dxgi => new DxgiMonitorSource(screen.DeviceName, screen.Bounds),
        _ => new GdiMonitorSource(screen.Bounds),
    };

    static void Drop(Slot slot)
    {
        try { slot.Source?.Dispose(); } catch (Exception) { }
        slot.Source = null;
    }

    public RawFrame? CaptureRaw(int monitorIndex, int maxWidth)
    {
        RawFrame? result = null;
        With(monitorIndex, (slot, source) =>
        {
            var fresh = source.Serial != slot.Raw;
            if (fresh || slot.Cache is null || slot.RawWidth != maxWidth)
            {
                source.Read((data, width, height, stride) =>
                {
                    var bytes = FrameConverter.ToBgra(data, width, height, stride, maxWidth, out var w, out var h);
                    slot.Cache = new RawFrame(bytes, w, h, true);
                });
                slot.Raw = source.Serial; slot.RawWidth = maxWidth;
            }
            result = new RawFrame(slot.Cache!.Bgra, slot.Cache.Width, slot.Cache.Height, fresh);
        });
        return result;
    }

    public bool CaptureInto(int monitorIndex, int maxWidth, VideoFrame target, out bool changed)
    {
        var differs = false;
        var ok = With(monitorIndex, (slot, source) =>
        {
            differs = source.Serial != slot.Into || maxWidth != slot.IntoWidth;
            // Os buffers do codificador se alternam; o que já contém esta imagem neste tamanho não é convertido de novo.
            if (target.Content != (source.Serial, maxWidth))
            {
                source.Read((data, width, height, stride) => FrameConverter.FromBgra(data, width, height, stride, maxWidth, target.Layout, target));
                target.Content = (source.Serial, maxWidth);
            }
            slot.Into = source.Serial; slot.IntoWidth = maxWidth;
        });
        changed = differs;
        return ok;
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
        lock (fingerprints)
        {
            var changed = true;
            if (fingerprints.TryGetValue(monitor, out var previous))
            {
                var diff = 0; for (var i = 0; i < data.Length; i++) diff += Math.Abs(data[i] - previous[i]);
                changed = diff > 40;
            }
            if (changed) fingerprints[monitor] = data;
            return changed;
        }
    }

    List<Slot> All() { lock (gate) return slots.Values.ToList(); }

    void ReleaseIdle()
    {
        foreach (var slot in All())
        {
            // Um slot ocupado está em uso: fica para a próxima volta.
            if (!Monitor.TryEnter(slot)) continue;
            try { if (slot.Source is not null && DateTime.UtcNow - slot.LastUse > IdleAfter) { Drop(slot); slot.Cache = null; } }
            finally { Monitor.Exit(slot); }
        }
    }

    public void Release()
    {
        foreach (var slot in All()) lock (slot) { Drop(slot); slot.Cache = null; slot.Into = 0; slot.Raw = 0; }
        lock (fingerprints) fingerprints.Clear();
    }

    public void Dispose() { idleTimer.Dispose(); Release(); }
}
