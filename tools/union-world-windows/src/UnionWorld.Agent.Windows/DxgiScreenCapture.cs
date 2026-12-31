using System.Drawing;
using System.Runtime.InteropServices;
using UnionWorld.Agent.Core.Live;
using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura de um monitor pelo DXGI Desktop Duplication (Windows 8 em diante), sem borda do sistema. A imagem vem sem rotação e sem cursor:
/// os dois são aplicados aqui. O acesso é perdido em troca de resolução, tela cheia exclusiva, bloqueio e UAC; o serviço recria a fonte.
/// Não há acesso à tela segura (só um processo do sistema teria), e conteúdo protegido já vem apagado pelo Windows.
/// </summary>
internal sealed class DxgiMonitorSource : IMonitorSource
{
    [DllImport("user32.dll")] static extern bool InvalidateRect(IntPtr window, IntPtr rect, bool erase);
    bool repaintRequested;
    readonly ID3D11Device device;
    readonly IDXGIOutputDuplication duplication;
    readonly StagingSurface staging = new();
    readonly int rotation;
    readonly CursorOverlay overlay = new();
    IntPtr rotated; int rotatedSize;
    CursorShape? cursor; int cursorX, cursorY; bool cursorVisible, hasImage;

    public string Backend => CaptureMechanisms.Dxgi;
    public Rectangle Bounds { get; }
    public bool SystemBorder => false;
    public long Serial { get; private set; }

    public DxgiMonitorSource(string deviceName, Rectangle bounds)
    {
        Bounds = bounds;
        using var factory = DXGI.CreateDXGIFactory1<IDXGIFactory1>();
        for (uint a = 0; factory.EnumAdapters1(a, out var adapter).Success; a++)
        {
            using (adapter)
            {
                for (uint o = 0; adapter.EnumOutputs(o, out var output).Success; o++)
                {
                    using (output)
                    {
                        var description = output.Description;
                        if (!string.Equals(description.DeviceName, deviceName, StringComparison.OrdinalIgnoreCase)) continue;
                        // O dispositivo precisa ser da placa em que o monitor está ligado.
                        D3D11.D3D11CreateDevice(adapter, DriverType.Unknown, DeviceCreationFlags.BgraSupport, new[] { FeatureLevel.Level_11_1, FeatureLevel.Level_11_0, FeatureLevel.Level_10_1 }, out var created).CheckError();
                        device = created!;
                        try
                        {
                            using var output1 = output.QueryInterface<IDXGIOutput1>();
                            duplication = output1.DuplicateOutput(device);
                        }
                        catch { device.Dispose(); throw; }
                        rotation = description.Rotation switch { ModeRotation.Rotate90 => 90, ModeRotation.Rotate180 => 180, ModeRotation.Rotate270 => 270, _ => 0 };
                        return;
                    }
                }
            }
        }
        throw new NotSupportedException("Monitor não encontrado no DXGI (sessão remota ou placa sem suporte).");
    }

    /// <summary>
    /// Logo após abrir a duplicação o Windows costuma entregar uma atualização só do mouse, com a superfície ainda em branco. Essa não vale
    /// como imagem: espera-se a primeira apresentação real da área de trabalho (o cursor informado antes dela é guardado).
    /// </summary>
    public CaptureUpdate Update(TimeSpan firstFrameWait)
    {
        var deadline = DateTime.UtcNow + firstFrameWait;
        while (true)
        {
            var result = duplication.AcquireNextFrame(hasImage || firstFrameWait <= TimeSpan.Zero ? 0u : 50u, out var info, out var resource);
            if (result == Vortice.DXGI.ResultCode.WaitTimeout)
            {
                if (hasImage) return CaptureUpdate.Frame;
                RequestRepaint();
                if (DateTime.UtcNow >= deadline) return CaptureUpdate.NoImage;
                continue;
            }
            if (result == Vortice.DXGI.ResultCode.AccessLost) return CaptureUpdate.Lost;
            result.CheckError();
            try
            {
                var changed = false;
                if (info.LastPresentTime != 0)
                {
                    using var texture = resource.QueryInterface<ID3D11Texture2D>();
                    staging.CopyFrom(device, texture);
                    changed = hasImage = true;
                }
                if (info.LastMouseUpdateTime != 0)
                {
                    var visible = info.PointerPosition.Visible;
                    var x = info.PointerPosition.Position.X; var y = info.PointerPosition.Position.Y;
                    changed |= visible != cursorVisible || (visible && (x != cursorX || y != cursorY));
                    cursorVisible = visible; cursorX = x; cursorY = y;
                }
                if (info.PointerShapeBufferSize > 0) { ReadCursorShape((int)info.PointerShapeBufferSize); changed = true; }
                if (changed && hasImage) Serial = ImageSerial.Next();
            }
            finally { resource?.Dispose(); duplication.ReleaseFrame(); }
            if (hasImage) return CaptureUpdate.Frame;
            if (DateTime.UtcNow >= deadline) return CaptureUpdate.NoImage;
        }
    }

    /// <summary>
    /// O DXGI só entrega quando algo é desenhado. Numa tela parada pede-se, uma vez, que as janelas se redesenhem: continua sendo o
    /// DXGI, sem recorrer a outro mecanismo.
    /// </summary>
    void RequestRepaint()
    {
        if (repaintRequested) return;
        repaintRequested = true;
        InvalidateRect(IntPtr.Zero, IntPtr.Zero, false);
    }

    unsafe void ReadCursorShape(int size)
    {
        var buffer = new byte[size];
        fixed (byte* p = buffer)
        {
            duplication.GetFramePointerShape((uint)size, (IntPtr)p, out _, out var shape);
            var kind = (int)shape.Type;
            if (kind is 1 or 2 or 4) cursor = new CursorShape((CursorKind)kind, (int)shape.Width, (int)shape.Height, (int)shape.Pitch, buffer);
        }
    }

    public void Read(PixelReader reader)
    {
        var draw = cursorVisible && cursor is not null;
        staging.Map(device, draw && rotation == 0, (data, width, height, stride) =>
        {
            if (rotation != 0)
            {
                // Só monitor girado paga esta cópia.
                var (w, h) = FrameRotation.Size(width, height, rotation);
                if (rotatedSize != w * h * 4) { if (rotated != IntPtr.Zero) Marshal.FreeHGlobal(rotated); rotated = Marshal.AllocHGlobal(rotatedSize = w * h * 4); }
                FrameRotation.Rotate(data, width, height, stride, rotation, rotated);
                data = rotated; width = w; height = h; stride = w * 4;
            }
            if (draw) overlay.Draw(data, width, height, stride, cursor!, cursorX, cursorY);
            try { reader(data, width, height, stride); }
            finally { if (draw) overlay.Restore(data, stride); }
        });
    }

    public void Dispose()
    {
        try { duplication.Dispose(); } catch (Exception) { }
        staging.Dispose();
        if (rotated != IntPtr.Zero) { Marshal.FreeHGlobal(rotated); rotated = IntPtr.Zero; rotatedSize = 0; }
        try { device.ImmediateContext.ClearState(); device.Dispose(); } catch (Exception) { }
    }
}
