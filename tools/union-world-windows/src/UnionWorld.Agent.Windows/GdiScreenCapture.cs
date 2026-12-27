using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura de tela por GDI (BitBlt): é o plano B quando o Windows Graphics Capture não está disponível (Windows antigo, sem GPU,
/// sessão remota). Retorna null quando a área de trabalho de entrada não está acessível (bloqueio, UAC, tela segura): nada é capturado.
/// </summary>
public sealed class GdiScreenCapture : IScreenCapture
{
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);

    readonly Dictionary<int, byte[]> fingerprints = new();
    static readonly ImageCodecInfo Jpeg = ImageCodecInfo.GetImageEncoders().First(e => e.FormatID == ImageFormat.Jpeg.Guid);

    public string Backend => "gdi";
    public void Release() { }

    public RawFrame? CaptureRaw(int monitorIndex, int maxWidth)
    {
        var screens = Screen.AllScreens;
        if (monitorIndex < 0 || monitorIndex >= screens.Length || !DesktopAccessible()) return null;
        var bounds = screens[monitorIndex].Bounds;
        try
        {
            using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
            var data = full.LockBits(new Rectangle(0, 0, full.Width, full.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                var bytes = new byte[data.Stride * full.Height];
                Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
                var scaled = WgcMonitorSession.Downscale(bytes, full.Width, full.Height, data.Stride, maxWidth, out var w, out var h);
                return new RawFrame(scaled, w, h, true);
            }
            finally { full.UnlockBits(data); }
        }
        catch (Exception e) when (e is ExternalException or ArgumentException or InvalidOperationException) { return null; }
    }

    public IReadOnlyList<MonitorInfo> Monitors() => DisplayInfo.Monitors();

    public bool CaptureInto(int monitorIndex, int maxWidth, VideoFrame target, out bool changed)
    {
        changed = false;
        var screens = Screen.AllScreens;
        if (monitorIndex < 0 || monitorIndex >= screens.Length || !DesktopAccessible()) return false;
        var bounds = screens[monitorIndex].Bounds;
        try
        {
            using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
            var data = full.LockBits(new Rectangle(0, 0, full.Width, full.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try { FrameConverter.FromBgra(data.Scan0, full.Width, full.Height, data.Stride, maxWidth, target.Layout, target); }
            finally { full.UnlockBits(data); }
            changed = true;
            return true;
        }
        catch (Exception e) when (e is ExternalException or ArgumentException or InvalidOperationException) { return false; }
    }

    static bool DesktopAccessible()
    {
        var desktop = OpenInputDesktop(0, false, 0x0100);
        if (desktop == IntPtr.Zero) return false;
        CloseDesktop(desktop);
        return true;
    }

    public ScreenFrame? Capture(int monitorIndex, int maxWidth, int quality)
    {
        var screens = Screen.AllScreens;
        if (monitorIndex < 0 || monitorIndex >= screens.Length || !DesktopAccessible()) return null;
        var bounds = screens[monitorIndex].Bounds;
        try
        {
            using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
            var width = Math.Max(160, Math.Min(maxWidth, bounds.Width)) & ~1;
            var height = Math.Max(90, (int)Math.Round(bounds.Height * (width / (double)bounds.Width))) & ~1;
            using var scaled = width == bounds.Width ? null : new Bitmap(width, height, PixelFormat.Format24bppRgb);
            if (scaled is not null)
            {
                using var g = Graphics.FromImage(scaled);
                g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.CompositingQuality = CompositingQuality.HighSpeed;
                g.DrawImage(full, new Rectangle(0, 0, width, height), 0, 0, bounds.Width, bounds.Height, GraphicsUnit.Pixel);
            }
            var image = (Image?)scaled ?? full;
            var changed = HasChanged(monitorIndex, image);
            using var stream = new MemoryStream(64 * 1024);
            using var parameters = new EncoderParameters(1);
            parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Clamp(quality, 20, 95));
            image.Save(stream, Jpeg, parameters);
            return new ScreenFrame(stream.ToArray(), image.Width, image.Height, changed);
        }
        catch (Exception e) when (e is ExternalException or ArgumentException or InvalidOperationException) { return null; }
    }

    /// <summary>Compara uma miniatura 32x18 em tons de cinza com a anterior: tela parada não gera quadros nem capturas novas.</summary>
    bool HasChanged(int monitor, Image image)
    {
        using var small = new Bitmap(32, 18, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(small)) { g.InterpolationMode = InterpolationMode.Bilinear; g.DrawImage(image, new Rectangle(0, 0, 32, 18)); }
        var data = new byte[32 * 18];
        for (var y = 0; y < 18; y++) for (var x = 0; x < 32; x++) { var c = small.GetPixel(x, y); data[y * 32 + x] = (byte)((c.R * 30 + c.G * 59 + c.B * 11) / 100); }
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
