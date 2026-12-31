using System.Drawing;
using System.Runtime.InteropServices;
using UnionWorld.Agent.Core.Live;
using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;
using Windows.Foundation.Metadata;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Security.Authorization.AppCapabilityAccess;
using WinRT;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura sem a borda amarela, pela API oficial (Windows 11 / build 20348 em diante). O Windows é quem autoriza e guarda a escolha; só se
/// a resposta for "permitido" a borda é desligada. Negado pela pessoa ou pela política do computador: a borda fica.
/// </summary>
internal static class BorderlessCapture
{
    static readonly object gate = new();
    static Task<BorderlessState>? request;
    static DateTime answeredAt;
    static BorderlessState? known;
    static bool waited;

    public static bool ApiPresent { get; } =
        ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "IsBorderRequired")
        && ApiInformation.IsTypePresent("Windows.Graphics.Capture.GraphicsCaptureAccess");

    /// <summary>Espera no máximo <paramref name="wait"/>; sem resposta ainda, devolve Pending e a borda permanece.</summary>
    public static BorderlessState Query(TimeSpan wait)
    {
        if (!ApiPresent || !GraphicsCaptureSession.IsSupported()) return BorderlessState.Unsupported;
        Task<BorderlessState> current;
        lock (gate)
        {
            // A pessoa pode mudar a privacidade do Windows com o agente aberto: a resposta é pedida de novo depois de um minuto.
            if (request is null || (request.IsCompleted && DateTime.UtcNow - answeredAt > TimeSpan.FromMinutes(1))) request = Task.Run(RequestAsync);
            current = request;
        }
        // A espera acontece uma única vez: com um pedido do Windows aberto na tela, a captura não pode parar a cada quadro.
        if (current.IsCompleted) return (known = current.Result).Value;
        if (known is { } previous) return previous;
        if (waited) return BorderlessState.Pending;
        waited = true;
        return current.Wait(wait) ? (known = current.Result).Value : BorderlessState.Pending;
    }

    static async Task<BorderlessState> RequestAsync()
    {
        try
        {
            var status = await GraphicsCaptureAccess.RequestAccessAsync(GraphicsCaptureAccessKind.Borderless);
            return status switch
            {
                AppCapabilityAccessStatus.Allowed => BorderlessState.Allowed,
                AppCapabilityAccessStatus.NotDeclaredByApp => BorderlessState.Unsupported, // exigiria pacote: não é uma negativa da pessoa
                _ => BorderlessState.Denied,
            };
        }
        catch (Exception e) when (e is not OutOfMemoryException) { return BorderlessState.Unsupported; }
        finally { answeredAt = DateTime.UtcNow; }
    }
}

/// <summary>
/// Captura de um monitor pelo Windows Graphics Capture: usa a GPU, só entrega quadro quando a tela muda e inclui o cursor. Lança exceção se
/// o sistema ou a GPU não suportam (o serviço passa para o próximo mecanismo).
/// </summary>
internal sealed class WgcMonitorSource : IMonitorSource
{
    [ComImport, System.Runtime.InteropServices.Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow(IntPtr window, [In] ref System.Guid iid);
        IntPtr CreateForMonitor(IntPtr monitor, [In] ref System.Guid iid);
    }

    [ComImport, System.Runtime.InteropServices.Guid("A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDirect3DDxgiInterfaceAccess { IntPtr GetInterface([In] ref System.Guid iid); }

    [DllImport("d3d11.dll", EntryPoint = "CreateDirect3D11DeviceFromDXGIDevice", SetLastError = true)]
    static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);
    [DllImport("combase.dll")] static extern int RoGetActivationFactory(IntPtr activatableClassId, [In] ref System.Guid iid, out IntPtr factory);
    [DllImport("combase.dll", CharSet = CharSet.Unicode)] static extern int WindowsCreateString(string source, int length, out IntPtr hstring);
    [DllImport("combase.dll")] static extern int WindowsDeleteString(IntPtr hstring);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point pt, uint flags);

    static readonly System.Guid GraphicsCaptureItemIid = new("79C3F95B-31F7-4EC2-A464-632EF5D30760");
    static readonly System.Guid Texture2DIid = new("6F15AAF2-D208-4E89-9AB4-489535D34F9C");

    readonly ID3D11Device device;
    readonly IDirect3DDevice winrtDevice;
    readonly GraphicsCaptureItem item;
    readonly Direct3D11CaptureFramePool pool;
    readonly GraphicsCaptureSession session;
    readonly StagingSurface staging = new();
    int contentW, contentH;
    volatile bool closed;
    readonly object frames = new();
    Direct3D11CaptureFrame? latest;

    public string Backend => CaptureMechanisms.Wgc;
    public Rectangle Bounds { get; }
    public bool SystemBorder { get; } = true;
    public long Serial { get; private set; }

    public WgcMonitorSource(Rectangle bounds)
    {
        if (!GraphicsCaptureSession.IsSupported()) throw new NotSupportedException("Windows Graphics Capture não é suportado neste Windows.");
        Bounds = bounds;
        D3D11.D3D11CreateDevice(null, DriverType.Hardware, DeviceCreationFlags.BgraSupport, new[] { FeatureLevel.Level_11_1, FeatureLevel.Level_11_0, FeatureLevel.Level_10_1 }, out var created).CheckError();
        device = created!;
        using var dxgi = device.QueryInterface<IDXGIDevice>();
        Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi.NativePointer, out var abi));
        try { winrtDevice = MarshalInterface<IDirect3DDevice>.FromAbi(abi); } finally { Marshal.Release(abi); }

        var monitor = MonitorFromPoint(new Point(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2), 2 /* MONITOR_DEFAULTTONEAREST */);
        item = CreateItem(monitor);
        item.Closed += (_, _) => closed = true;
        pool = Direct3D11CaptureFramePool.CreateFreeThreaded(winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, item.Size);
        session = pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled = true;
        // Antes de iniciar, para a borda nem aparecer.
        if (BorderlessCapture.Query(TimeSpan.FromSeconds(2)) == BorderlessState.Allowed)
        {
            try { session.IsBorderRequired = false; SystemBorder = false; }
            catch (Exception e) when (e is not OutOfMemoryException) { /* o Windows recusou: a borda permanece */ }
        }
        // O quadro é recolhido assim que chega e só o mais novo fica guardado. Deixá-lo no pool enchia os buffers com imagens antigas e os
        // quadros seguintes eram descartados: depois que a tela parava, o visualizador podia ficar com um estado já ultrapassado.
        pool.FrameArrived += OnFrame;
        session.StartCapture();
    }

    void OnFrame(Direct3D11CaptureFramePool sender, object _)
    {
        lock (frames)
        {
            // Roda numa thread do sistema: uma exceção aqui derrubaria o agente. Sem quadro novo, a fonte é recriada.
            try
            {
                if (closed || sender.TryGetNextFrame() is not { } frame) return;
                latest?.Dispose(); latest = frame;
            }
            catch (Exception e) when (e is not OutOfMemoryException) { closed = true; }
        }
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

    public CaptureUpdate Update(TimeSpan firstFrameWait)
    {
        if (closed) return CaptureUpdate.Lost;
        Direct3D11CaptureFrame? newest;
        var deadline = DateTime.UtcNow + firstFrameWait;
        while (true)
        {
            lock (frames) { newest = latest; latest = null; }
            if (newest is not null || Serial != 0 || DateTime.UtcNow >= deadline) break;
            Thread.Sleep(8);
        }
        if (newest is null) return Serial != 0 ? CaptureUpdate.Frame : CaptureUpdate.NoImage;
        using (newest)
        {
            var size = newest.ContentSize;
            if (contentW != 0 && (size.Width != contentW || size.Height != contentH)) pool.Recreate(winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, size);
            contentW = size.Width; contentH = size.Height;
            var access = newest.Surface.As<IDirect3DDxgiInterfaceAccess>();
            var iid = Texture2DIid;
            var ptr = access.GetInterface(ref iid);
            using var texture = new ID3D11Texture2D(ptr);
            staging.CopyFrom(device, texture);
            Serial = ImageSerial.Next();
        }
        return CaptureUpdate.Frame;
    }

    public void Read(PixelReader reader) => staging.Map(device, false, (data, width, height, stride) =>
        reader(data, Math.Min(contentW > 0 ? contentW : width, width), Math.Min(contentH > 0 ? contentH : height, height), stride));

    public void Dispose()
    {
        closed = true;
        lock (frames) { latest?.Dispose(); latest = null; }
        try { session.Dispose(); } catch (Exception) { }
        try { pool.Dispose(); } catch (Exception) { }
        staging.Dispose();
        try { device.ImmediateContext.ClearState(); device.Dispose(); } catch (Exception) { }
    }
}
