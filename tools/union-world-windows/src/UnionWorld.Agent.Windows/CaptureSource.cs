using System.Drawing;
using Vortice.Direct3D11;
using Vortice.DXGI;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

internal enum SourceUpdate { Frame, NoImage, Lost }

/// <summary>Pixels BGRA do quadro atual, válidos só durante a chamada.</summary>
internal delegate void PixelReader(IntPtr data, int width, int height, int stride);

/// <summary>
/// Um mecanismo de captura olhando um monitor. Não decide nada sobre escala, formato, troca de mecanismo ou tempo de vida: isso é do
/// <see cref="ScreenCaptureService"/>, que também serializa o acesso.
/// </summary>
internal interface IMonitorSource : IDisposable
{
    string Backend { get; }
    Rectangle Bounds { get; }
    /// <summary>Se o Windows desenha a borda de captura enquanto esta fonte existe.</summary>
    bool SystemBorder { get; }
    /// <summary>Busca a imagem mais nova. <paramref name="firstFrameWait"/> só vale enquanto ainda não há imagem nenhuma.</summary>
    SourceUpdate Update(TimeSpan firstFrameWait);
    /// <summary>Número da imagem atual: muda só quando a tela (ou o cursor) muda, e nunca se repete entre fontes.</summary>
    long Serial { get; }
    void Read(PixelReader reader);
}

internal static class ImageSerial
{
    static long last;
    public static long Next() => Interlocked.Increment(ref last);
}

/// <summary>Textura de leitura na memória do sistema, recriada só quando o tamanho ou o formato mudam.</summary>
internal sealed class StagingSurface : IDisposable
{
    ID3D11Texture2D? texture;
    public int Width { get; private set; }
    public int Height { get; private set; }

    public void CopyFrom(ID3D11Device device, ID3D11Texture2D source)
    {
        var desc = source.Description;
        if (texture is null || Width != desc.Width || Height != desc.Height)
        {
            texture?.Dispose();
            texture = device.CreateTexture2D(new Texture2DDescription
            {
                Width = desc.Width, Height = desc.Height, MipLevels = 1, ArraySize = 1, Format = desc.Format,
                SampleDescription = new SampleDescription(1, 0), Usage = ResourceUsage.Staging, BindFlags = BindFlags.None,
                CPUAccessFlags = CpuAccessFlags.Read | CpuAccessFlags.Write, // escrita: só o cursor do DXGI, desfeita em seguida
            });
            Width = (int)desc.Width; Height = (int)desc.Height;
        }
        device.ImmediateContext.CopyResource(texture, source);
    }

    public void Map(ID3D11Device device, bool write, PixelReader reader)
    {
        var context = device.ImmediateContext;
        var mapped = context.Map(texture!, 0, write ? MapMode.ReadWrite : MapMode.Read, Vortice.Direct3D11.MapFlags.None);
        try { reader(mapped.DataPointer, Width, Height, (int)mapped.RowPitch); }
        finally { context.Unmap(texture!, 0); }
    }

    public void Dispose() { texture?.Dispose(); texture = null; }
}
