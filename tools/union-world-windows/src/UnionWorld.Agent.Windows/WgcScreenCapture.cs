using System.Runtime.InteropServices;
using System.Windows.Forms;
using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using WinRT;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura de um monitor pelo Windows Graphics Capture (WGC): usa a GPU, só entrega quadro quando a tela muda e inclui o cursor. A sessão
/// existe apenas enquanto há consumo (transmissão ao vivo ou captura agendada) e é liberada logo depois; enquanto ela existe o Windows
/// mostra a borda de captura, que também serve de indicação visível. Lança exceção se o sistema ou a GPU não suportam (o chamador cai para GDI).
/// </summary>
internal sealed class WgcMonitorSession : IDisposable
{
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow(IntPtr window, [In] ref Guid iid);
        IntPtr CreateForMonitor(IntPtr monitor, [In] ref Guid iid);
    }

    [ComImport, Guid("A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDirect3DDxgiInterfaceAccess { IntPtr GetInterface([In] ref Guid iid); }

    [DllImport("d3d11.dll", EntryPoint = "CreateDirect3D11DeviceFromDXGIDevice", SetLastError = true)]
    static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);
    [DllImport("combase.dll")] static extern int RoGetActivationFactory(IntPtr activatableClassId, [In] ref Guid iid, out IntPtr factory);
    [DllImport("combase.dll", CharSet = CharSet.Unicode)] static extern int WindowsCreateString(string source, int length, out IntPtr hstring);
    [DllImport("combase.dll")] static extern int WindowsDeleteString(IntPtr hstring);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(System.Drawing.Point pt, uint flags);

    static readonly Guid GraphicsCaptureItemIid = new("79C3F95B-31F7-4EC2-A464-632EF5D30760");
    static readonly Guid Texture2DIid = new("6F15AAF2-D208-4E89-9AB4-489535D34F9C");

    readonly ID3D11Device device;
    readonly IDirect3DDevice winrtDevice;
    readonly GraphicsCaptureItem item;
    readonly Direct3D11CaptureFramePool pool;
    readonly GraphicsCaptureSession session;
    readonly object gate = new();
    ID3D11Texture2D? staging;
    int stagingW, stagingH;
    byte[]? last; int lastW, lastH;
    volatile bool closed;
    public DateTime LastUse { get; set; } = DateTime.UtcNow;
    public bool IsClosed => closed;

    public WgcMonitorSession(System.Drawing.Rectangle bounds)
    {
        if (!GraphicsCaptureSession.IsSupported()) throw new NotSupportedException("Windows Graphics Capture não é suportado neste Windows.");
        D3D11.D3D11CreateDevice(null, DriverType.Hardware, DeviceCreationFlags.BgraSupport, new[] { FeatureLevel.Level_11_1, FeatureLevel.Level_11_0, FeatureLevel.Level_10_1 }, out var created).CheckError();
        device = created!;
        using var dxgi = device.QueryInterface<IDXGIDevice>();
        Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi.NativePointer, out var abi));
        try { winrtDevice = MarshalInterface<IDirect3DDevice>.FromAbi(abi); } finally { Marshal.Release(abi); }

        var monitor = MonitorFromPoint(new System.Drawing.Point(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2), 2 /* MONITOR_DEFAULTTONEAREST */);
        item = CreateItem(monitor);
        item.Closed += (_, _) => closed = true;
        pool = Direct3D11CaptureFramePool.CreateFreeThreaded(winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, item.Size);
        session = pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled = true;
        session.StartCapture();
    }

    static GraphicsCaptureItem CreateItem(IntPtr monitor)
    {
        const string cls = "Windows.Graphics.Capture.GraphicsCaptureItem";
        Marshal.ThrowExceptionForHR(WindowsCreateString(cls, cls.Length, out var hstring));
        try
        {
            var interopIid = typeof(IGraphicsCaptureItemInterop).GUID;
            Marshal.ThrowExceptionForHR(RoGetActivationFactory(hstring, ref interopIid, out var factory));
            try
            {
                var interop = (IGraphicsCaptureItemInterop)Marshal.GetObjectForIUnknown(factory);
                var iid = GraphicsCaptureItemIid;
                var itemPtr = interop.CreateForMonitor(monitor, ref iid);
                try { return GraphicsCaptureItem.FromAbi(itemPtr); } finally { Marshal.Release(itemPtr); }
            }
            finally { Marshal.Release(factory); }
        }
        finally { WindowsDeleteString(hstring); }
    }

    /// <summary>Último quadro disponível reduzido para <paramref name="maxWidth"/>. Changed é verdadeiro quando chegou quadro novo.</summary>
    public Core.Live.RawFrame? Read(int maxWidth, TimeSpan firstFrameWait)
    {
        lock (gate)
        {
            if (closed) return null;
            LastUse = DateTime.UtcNow;
            Direct3D11CaptureFrame? newest = null;
            var deadline = DateTime.UtcNow + firstFrameWait;
            do
            {
                while (pool.TryGetNextFrame() is { } frame) { newest?.Dispose(); newest = frame; }
                if (newest is not null || last is not null || DateTime.UtcNow >= deadline) break;
                Thread.Sleep(8);
            } while (true);

            if (newest is null)
                return last is null ? null : new Core.Live.RawFrame(Downscale(last, lastW, lastH, lastW * 4, maxWidth, out var w0, out var h0), w0, h0, false);
            using (newest)
            {
                var size = newest.ContentSize;
                if (size.Width != lastW || size.Height != lastH) pool.Recreate(winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, newest.ContentSize);
                var access = newest.Surface.As<IDirect3DDxgiInterfaceAccess>();
                var iid = Texture2DIid;
                var ptr = access.GetInterface(ref iid);
                using var texture = new ID3D11Texture2D(ptr);
                var desc = texture.Description;
                if (staging is null || stagingW != desc.Width || stagingH != desc.Height)
                {
                    staging?.Dispose();
                    staging = device.CreateTexture2D(new Texture2DDescription
                    {
                        Width = desc.Width, Height = desc.Height, MipLevels = 1, ArraySize = 1, Format = desc.Format,
                        SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None, CPUAccessFlags = CpuAccessFlags.Read,
                    });
                    stagingW = (int)desc.Width; stagingH = (int)desc.Height;
                }
                var context = device.ImmediateContext;
                context.CopyResource(staging, texture);
                var mapped = context.Map(staging, 0, MapMode.Read, Vortice.Direct3D11.MapFlags.None);
                try
                {
                    var w = Math.Min(size.Width, (int)desc.Width); var h = Math.Min(size.Height, (int)desc.Height);
                    var full = new byte[w * h * 4];
                    for (var y = 0; y < h; y++) Marshal.Copy(mapped.DataPointer + y * (int)mapped.RowPitch, full, y * w * 4, w * 4);
                    last = full; lastW = w; lastH = h;
                }
                finally { context.Unmap(staging, 0); }
                return new Core.Live.RawFrame(Downscale(last!, lastW, lastH, lastW * 4, maxWidth, out var w1, out var h1), w1, h1, true);
            }
        }
    }

    /// <summary>Redução por média 2x2 em torno de cada ponto amostrado (suficiente para tela; rápido e sem alocação extra além do destino).</summary>
    internal static unsafe byte[] Downscale(byte[] src, int srcW, int srcH, int stride, int maxWidth, out int dstW, out int dstH)
    {
        dstW = Math.Max(160, Math.Min(maxWidth, srcW)) & ~1;
        dstH = Math.Max(90, (int)Math.Round(srcH * (dstW / (double)srcW))) & ~1;
        if (dstW == srcW && dstH == srcH) return src.AsSpan(0, srcW * srcH * 4).ToArray();
        var dst = new byte[dstW * dstH * 4];
        var xRatio = srcW / (double)dstW; var yRatio = srcH / (double)dstH;
        var w = dstW; var h = dstH; var sw = srcW; var sh = srcH;
        fixed (byte* s = src) fixed (byte* d = dst)
        {
            var sp = (IntPtr)s; var dp = (IntPtr)d;
            Parallel.For(0, h, y =>
            {
                var sBase = (byte*)sp; var dBase = (byte*)dp;
                var y0 = Math.Min(sh - 1, (int)(y * yRatio)); var y1 = Math.Min(sh - 1, y0 + 1);
                for (var x = 0; x < w; x++)
                {
                    var x0 = Math.Min(sw - 1, (int)(x * xRatio)); var x1 = Math.Min(sw - 1, x0 + 1);
                    var p00 = sBase + y0 * stride + x0 * 4; var p01 = sBase + y0 * stride + x1 * 4;
                    var p10 = sBase + y1 * stride + x0 * 4; var p11 = sBase + y1 * stride + x1 * 4;
                    var o = dBase + (y * w + x) * 4;
                    o[0] = (byte)((p00[0] + p01[0] + p10[0] + p11[0]) >> 2); o[1] = (byte)((p00[1] + p01[1] + p10[1] + p11[1]) >> 2);
                    o[2] = (byte)((p00[2] + p01[2] + p10[2] + p11[2]) >> 2); o[3] = 255;
                }
            });
        }
        return dst;
    }

    public void Dispose()
    {
        lock (gate)
        {
            closed = true;
            try { session.Dispose(); } catch (Exception) { }
            try { pool.Dispose(); } catch (Exception) { }
            staging?.Dispose(); staging = null;
            try { device.ImmediateContext.ClearState(); device.Dispose(); } catch (Exception) { }
            last = null;
        }
    }
}
