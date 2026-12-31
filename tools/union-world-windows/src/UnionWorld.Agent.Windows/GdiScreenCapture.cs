using System.ComponentModel;
using System.Drawing;
using System.Runtime.InteropServices;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Captura por GDI (BitBlt): compatibilidade, para quando os outros mecanismos não existem ou falham (Windows antigo, sem GPU, sessão
/// remota). Trabalha sempre na CPU. Usa dois buffers fixos, desenha o cursor e compara com o quadro anterior para não repetir tela parada.
/// </summary>
internal sealed class GdiMonitorSource : IMonitorSource
{
    [StructLayout(LayoutKind.Sequential)]
    struct BitmapInfo { public uint Size; public int Width, Height; public ushort Planes, BitCount; public uint Compression, SizeImage; public int XPels, YPels; public uint Used, Important; public uint Colors; }
    [StructLayout(LayoutKind.Sequential)] struct CursorInfo { public uint Size, Flags; public IntPtr Cursor; public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct IconInfo { [MarshalAs(UnmanagedType.Bool)] public bool IsIcon; public int HotX, HotY; public IntPtr Mask, Color; }

    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window, IntPtr dc);
    [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CursorInfo info);
    [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr icon, out IconInfo info);
    [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr dc, int x, int y, IntPtr icon, int w, int h, uint step, IntPtr brush, uint flags);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll", SetLastError = true)] static extern IntPtr CreateDIBSection(IntPtr dc, ref BitmapInfo info, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll", SetLastError = true)] static extern bool BitBlt(IntPtr dc, int x, int y, int w, int h, IntPtr source, int sx, int sy, uint operation);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();

    readonly IntPtr[] dcs = new IntPtr[2];
    readonly IntPtr[] bitmaps = new IntPtr[2];
    readonly IntPtr[] bits = new IntPtr[2];
    readonly IntPtr[] previous = new IntPtr[2];
    int current;

    public string Backend => CaptureMechanisms.Gdi;
    public Rectangle Bounds { get; }
    public bool SystemBorder => false;
    public long Serial { get; private set; }

    public GdiMonitorSource(Rectangle bounds)
    {
        Bounds = bounds;
        var screen = GetDC(IntPtr.Zero);
        try
        {
            for (var i = 0; i < 2; i++)
            {
                var info = new BitmapInfo { Size = 40, Width = bounds.Width, Height = -bounds.Height /* de cima para baixo */, Planes = 1, BitCount = 32 };
                dcs[i] = CreateCompatibleDC(screen);
                bitmaps[i] = CreateDIBSection(screen, ref info, 0, out bits[i], IntPtr.Zero, 0);
                if (bitmaps[i] == IntPtr.Zero) { Dispose(); throw new Win32Exception("Sem memória para a captura GDI."); }
                previous[i] = SelectObject(dcs[i], bitmaps[i]);
            }
        }
        finally { ReleaseDC(IntPtr.Zero, screen); }
    }

    public unsafe CaptureUpdate Update(TimeSpan firstFrameWait)
    {
        var next = 1 - current;
        var screen = GetDC(IntPtr.Zero);
        if (screen == IntPtr.Zero) return CaptureUpdate.NoImage;
        try
        {
            if (!BitBlt(dcs[next], 0, 0, Bounds.Width, Bounds.Height, screen, Bounds.X, Bounds.Y, 0x00CC0020 /* SRCCOPY */)) return CaptureUpdate.NoImage;
        }
        finally { ReleaseDC(IntPtr.Zero, screen); }
        DrawCursor(dcs[next]);
        GdiFlush();
        var size = Bounds.Width * Bounds.Height * 4;
        if (Serial == 0 || !new ReadOnlySpan<byte>((void*)bits[next], size).SequenceEqual(new ReadOnlySpan<byte>((void*)bits[current], size)))
        {
            current = next; Serial = ImageSerial.Next();
        }
        return CaptureUpdate.Frame;
    }

    void DrawCursor(IntPtr dc)
    {
        var info = new CursorInfo { Size = (uint)Marshal.SizeOf<CursorInfo>() };
        if (!GetCursorInfo(ref info) || (info.Flags & 1) == 0 || !GetIconInfo(info.Cursor, out var icon)) return;
        try { DrawIconEx(dc, info.X - Bounds.X - icon.HotX, info.Y - Bounds.Y - icon.HotY, info.Cursor, 0, 0, 0, IntPtr.Zero, 0x3 /* DI_NORMAL */); }
        finally { if (icon.Mask != IntPtr.Zero) DeleteObject(icon.Mask); if (icon.Color != IntPtr.Zero) DeleteObject(icon.Color); }
    }

    public void Read(PixelReader reader) => reader(bits[current], Bounds.Width, Bounds.Height, Bounds.Width * 4);

    public void Dispose()
    {
        for (var i = 0; i < 2; i++)
        {
            if (previous[i] != IntPtr.Zero) SelectObject(dcs[i], previous[i]);
            if (bitmaps[i] != IntPtr.Zero) DeleteObject(bitmaps[i]);
            if (dcs[i] != IntPtr.Zero) DeleteDC(dcs[i]);
            previous[i] = bitmaps[i] = dcs[i] = bits[i] = IntPtr.Zero;
        }
    }
}
