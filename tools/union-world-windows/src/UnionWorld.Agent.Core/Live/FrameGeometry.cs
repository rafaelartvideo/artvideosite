namespace UnionWorld.Agent.Core.Live;

/// <summary>Formatos de cursor entregues pelo DXGI Desktop Duplication.</summary>
public enum CursorKind { Monochrome = 1, Color = 2, MaskedColor = 4 }

/// <summary>
/// Cursor como o sistema o descreve. Monocromático: 1 bit por ponto, máscara AND seguida da máscara XOR (a altura informada é o dobro).
/// Colorido: BGRA com transparência. Mascarado: BGRA em que o alfa 0 copia a cor e o alfa 255 faz XOR com a tela.
/// </summary>
public sealed record CursorShape(CursorKind Kind, int Width, int Height, int Pitch, byte[] Pixels);

/// <summary>
/// Desenha o cursor sobre o quadro e devolve a imagem como estava depois de usada: o quadro copiado da GPU continua limpo e nenhum quadro
/// inteiro precisa ser duplicado só por causa do ponteiro.
/// </summary>
public sealed class CursorOverlay
{
    byte[] saved = Array.Empty<byte>();
    int left, top, width, height;

    public unsafe void Draw(IntPtr frame, int frameWidth, int frameHeight, int stride, CursorShape shape, int x, int y)
    {
        var rows = shape.Kind == CursorKind.Monochrome ? shape.Height / 2 : shape.Height;
        left = Math.Max(0, x); top = Math.Max(0, y);
        width = Math.Max(0, Math.Min(frameWidth, x + shape.Width) - left);
        height = Math.Max(0, Math.Min(frameHeight, y + rows) - top);
        if (width == 0 || height == 0) return;
        if (saved.Length < width * height * 4) saved = new byte[width * height * 4];
        var basePtr = (byte*)frame;
        for (var row = 0; row < height; row++)
        {
            var target = basePtr + (long)(top + row) * stride + left * 4;
            fixed (byte* s = &saved[row * width * 4]) Buffer.MemoryCopy(target, s, width * 4, width * 4);
            var sy = top + row - y;
            for (var col = 0; col < width; col++)
            {
                var sx = left + col - x; var p = target + col * 4;
                if (shape.Kind == CursorKind.Monochrome)
                {
                    var bit = 0x80 >> (sx % 8); var and = (shape.Pixels[sy * shape.Pitch + sx / 8] & bit) != 0;
                    var xor = (shape.Pixels[(sy + rows) * shape.Pitch + sx / 8] & bit) != 0;
                    for (var c = 0; c < 3; c++) p[c] = (byte)((and ? p[c] : 0) ^ (xor ? 0xff : 0));
                    continue;
                }
                var o = sy * shape.Pitch + sx * 4; var alpha = shape.Pixels[o + 3];
                if (shape.Kind == CursorKind.MaskedColor)
                    for (var c = 0; c < 3; c++) p[c] = alpha != 0 ? (byte)(p[c] ^ shape.Pixels[o + c]) : shape.Pixels[o + c];
                else if (alpha != 0)
                    for (var c = 0; c < 3; c++) p[c] = (byte)((shape.Pixels[o + c] * alpha + p[c] * (255 - alpha) + 127) / 255);
            }
        }
    }

    public unsafe void Restore(IntPtr frame, int stride)
    {
        for (var row = 0; row < height; row++)
            fixed (byte* s = &saved[row * width * 4]) Buffer.MemoryCopy(s, (byte*)frame + (long)(top + row) * stride + left * 4, width * 4, width * 4);
        width = height = 0;
    }
}

/// <summary>
/// Gira o quadro de um monitor em retrato. O DXGI entrega a imagem sem a rotação do Windows; a área de trabalho (e as coordenadas do mouse
/// no suporte remoto) já estão giradas.
/// </summary>
public static class FrameRotation
{
    public static (int Width, int Height) Size(int width, int height, int degrees) => degrees is 90 or 270 ? (height, width) : (width, height);

    /// <summary><paramref name="degrees"/> no sentido horário (90, 180 ou 270). O destino é contíguo (largura * 4 por linha).</summary>
    public static unsafe void Rotate(IntPtr source, int width, int height, int stride, int degrees, IntPtr target)
    {
        var (w, h) = Size(width, height, degrees);
        var src = source; var dst = target;
        Parallel.For(0, h, y =>
        {
            var s = (byte*)src; var d = (uint*)((byte*)dst + (long)y * w * 4);
            for (var x = 0; x < w; x++)
            {
                var (sx, sy) = degrees switch { 90 => (y, height - 1 - x), 180 => (width - 1 - x, height - 1 - y), 270 => (width - 1 - y, x), _ => (x, y) };
                d[x] = *(uint*)(s + (long)sy * stride + sx * 4);
            }
        });
    }
}
