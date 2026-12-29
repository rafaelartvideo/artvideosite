namespace UnionWorld.Agent.Core.Live;

/// <summary>Disposição dos pixels entregues ao codificador: I420 (libvpx) ou NV12 (Media Foundation).</summary>
public enum FrameLayout { I420, Nv12 }

/// <summary>Quadro de vídeo num buffer reaproveitado: só há alocação quando o tamanho ou a disposição mudam.</summary>
public sealed class VideoFrame
{
    public byte[] Data { get; private set; } = Array.Empty<byte>();
    public int Width { get; private set; }
    public int Height { get; private set; }
    public FrameLayout Layout { get; private set; }
    public VideoFrame(FrameLayout layout = FrameLayout.I420) => Layout = layout;
    /// <summary>Qual imagem (e largura pedida) o buffer já contém: tela parada não é convertida de novo. Zero = desconhecida.</summary>
    public (long Image, int MaxWidth) Content { get; set; }

    public void Ensure(int width, int height, FrameLayout layout)
    {
        var size = checked(width * height * 3 / 2);
        if (Data.Length != size) Data = new byte[size];
        Content = default;
        Width = width; Height = height; Layout = layout;
    }
}

/// <summary>Codificador de um fluxo de vídeo. Não é seguro para uso simultâneo: cada transmissão usa o seu, numa única thread.</summary>
public interface IVideoEncoder : IDisposable
{
    string Codec { get; }          // "h264" ou "vp8"
    string Name { get; }           // nome para diagnóstico
    bool Hardware { get; }
    /// <summary>Bytes codificados do quadro, ou vazio quando o codificador ainda não devolveu saída.</summary>
    ReadOnlyMemory<byte> Encode(VideoFrame frame, int kbps, int fps, bool keyFrame);
}

/// <summary>O que este computador consegue codificar (testado de verdade, não apenas declarado pelo sistema).</summary>
public sealed record VideoSupport(bool H264, bool H264Hardware)
{
    public static VideoSupport Vp8Only { get; } = new(false, false);
}

public interface IVideoEncoderFactory
{
    VideoSupport Support { get; }
    FrameLayout LayoutFor(string codec);
    /// <summary>Cria o codificador pedido. Com aceleração permitida tenta o hardware primeiro e cai para software; lança se nenhum funcionar.</summary>
    IVideoEncoder Create(string codec, bool allowHardware, int width, int height, int fps, int kbps);
}

/// <summary>
/// Converte BGRA (tela) para I420 ou NV12 (BT.601, faixa limitada) já no tamanho final, direto da memória mapeada, sem buffers intermediários.
/// Quando reduz, faz a média 2x2 em torno do ponto amostrado.
/// </summary>
public static class FrameConverter
{
    /// <summary>Tamanho final: nunca amplia, preserva a proporção e devolve dimensões pares.</summary>
    public static (int Width, int Height) Fit(int sourceWidth, int sourceHeight, int maxWidth)
    {
        var width = maxWidth <= 0 ? sourceWidth : Math.Min(maxWidth, sourceWidth);
        width = Math.Max(Math.Min(160, sourceWidth), width);
        var height = width == sourceWidth ? sourceHeight : (int)Math.Round(sourceHeight * (width / (double)sourceWidth));
        return (Math.Max(2, width & ~1), Math.Max(2, height & ~1));
    }

    /// <summary>BGRA reduzido (média 2x2), direto da memória mapeada, para a captura em JPEG.</summary>
    public static unsafe byte[] ToBgra(IntPtr source, int srcW, int srcH, int stride, int maxWidth, out int dstW, out int dstH)
    {
        (dstW, dstH) = Fit(srcW, srcH, maxWidth);
        var dst = new byte[dstW * dstH * 4];
        var w = dstW; var h = dstH;
        var xRatio = srcW / (double)dstW; var yRatio = srcH / (double)dstH;
        var same = dstW == srcW && dstH == srcH;
        fixed (byte* d = dst)
        {
            var sp = source; var dp = (IntPtr)d;
            Parallel.For(0, h, y =>
            {
                var sBase = (byte*)sp; var dBase = (byte*)dp;
                if (same) { Buffer.MemoryCopy(sBase + (long)y * stride, dBase + (long)y * w * 4, w * 4, w * 4); return; }
                var y0 = Math.Min(srcH - 1, (int)(y * yRatio)); var y1 = Math.Min(srcH - 1, y0 + 1);
                for (var x = 0; x < w; x++)
                {
                    var x0 = Math.Min(srcW - 1, (int)(x * xRatio)); var x1 = Math.Min(srcW - 1, x0 + 1);
                    var p00 = sBase + (long)y0 * stride + x0 * 4; var p01 = sBase + (long)y0 * stride + x1 * 4;
                    var p10 = sBase + (long)y1 * stride + x0 * 4; var p11 = sBase + (long)y1 * stride + x1 * 4;
                    var o = dBase + ((long)y * w + x) * 4;
                    o[0] = (byte)((p00[0] + p01[0] + p10[0] + p11[0]) >> 2); o[1] = (byte)((p00[1] + p01[1] + p10[1] + p11[1]) >> 2);
                    o[2] = (byte)((p00[2] + p01[2] + p10[2] + p11[2]) >> 2);
                }
            });
        }
        for (var i = 3; i < dst.Length; i += 4) dst[i] = 255;
        return dst;
    }

    public static unsafe void FromBgra(IntPtr source, int sourceWidth, int sourceHeight, int stride, int maxWidth, FrameLayout layout, VideoFrame target)
    {
        var (width, height) = Fit(sourceWidth, sourceHeight, maxWidth);
        target.Ensure(width, height, layout);
        var scaled = width != (sourceWidth & ~1) || height != (sourceHeight & ~1);
        var xs = new int[width + 1]; var ys = new int[height + 1];
        for (var x = 0; x <= width; x++) xs[x] = scaled ? Math.Min(sourceWidth - 1, (int)((long)x * sourceWidth / width)) : Math.Min(sourceWidth - 1, x);
        for (var y = 0; y <= height; y++) ys[y] = scaled ? Math.Min(sourceHeight - 1, (int)((long)y * sourceHeight / height)) : Math.Min(sourceHeight - 1, y);

        fixed (byte* output = target.Data)
        fixed (int* px = xs, py = ys)
        {
            var src = source; var dst = (IntPtr)output; var mapX = (IntPtr)px; var mapY = (IntPtr)py;
            var chromaWidth = width / 2; var lumaSize = width * height; var nv12 = layout == FrameLayout.Nv12;
            // Cada iteração trata duas linhas de luma e uma de crominância.
            Parallel.For(0, height / 2, row =>
            {
                var s = (byte*)src; var d = (byte*)dst; var mx = (int*)mapX; var my = (int*)mapY;
                var y0 = row * 2; var y1 = y0 + 1;
                var luma0 = d + y0 * width; var luma1 = d + y1 * width;
                var u = nv12 ? d + lumaSize + row * width : d + lumaSize + row * chromaWidth;
                var v = nv12 ? u + 1 : d + lumaSize + lumaSize / 4 + row * chromaWidth;
                var step = nv12 ? 2 : 1;
                var top = s + (long)my[y0] * stride; var bottom = s + (long)my[y1] * stride;
                var topNext = scaled ? s + (long)Math.Min(sourceHeight - 1, my[y0] + 1) * stride : top;
                var bottomNext = scaled ? s + (long)Math.Min(sourceHeight - 1, my[y1] + 1) * stride : bottom;
                for (var x = 0; x < width; x += 2)
                {
                    int rSum = 0, gSum = 0, bSum = 0;
                    for (var k = 0; k < 2; k++)
                    {
                        var x0 = mx[x + k] * 4;
                        int b0, g0, r0, b1, g1, r1;
                        if (scaled)
                        {
                            var x1 = Math.Min(sourceWidth - 1, mx[x + k] + 1) * 4;
                            b0 = (top[x0] + top[x1] + topNext[x0] + topNext[x1] + 2) >> 2; g0 = (top[x0 + 1] + top[x1 + 1] + topNext[x0 + 1] + topNext[x1 + 1] + 2) >> 2; r0 = (top[x0 + 2] + top[x1 + 2] + topNext[x0 + 2] + topNext[x1 + 2] + 2) >> 2;
                            b1 = (bottom[x0] + bottom[x1] + bottomNext[x0] + bottomNext[x1] + 2) >> 2; g1 = (bottom[x0 + 1] + bottom[x1 + 1] + bottomNext[x0 + 1] + bottomNext[x1 + 1] + 2) >> 2; r1 = (bottom[x0 + 2] + bottom[x1 + 2] + bottomNext[x0 + 2] + bottomNext[x1 + 2] + 2) >> 2;
                        }
                        else
                        {
                            b0 = top[x0]; g0 = top[x0 + 1]; r0 = top[x0 + 2];
                            b1 = bottom[x0]; g1 = bottom[x0 + 1]; r1 = bottom[x0 + 2];
                        }
                        luma0[x + k] = (byte)(((66 * r0 + 129 * g0 + 25 * b0 + 128) >> 8) + 16);
                        luma1[x + k] = (byte)(((66 * r1 + 129 * g1 + 25 * b1 + 128) >> 8) + 16);
                        rSum += r0 + r1; gSum += g0 + g1; bSum += b0 + b1;
                    }
                    var r = (rSum + 2) >> 2; var g = (gSum + 2) >> 2; var b = (bSum + 2) >> 2;
                    var c = x / 2 * step;
                    u[c] = (byte)(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
                    v[c] = (byte)(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
                }
            });
        }
    }
}
