using System.Runtime.InteropServices;
using UnionWorld.Agent.Core.Live;
using vpxmd;

namespace UnionWorld.Agent.Rtc;

/// <summary>
/// VP8 em tempo real para tela, direto na libvpx (a mesma biblioteca que já acompanha o aplicativo): taxa constante, sem atraso de quadros,
/// modo de conteúdo de tela, várias threads e velocidade alta. Recebe I420 pronto, sem conversão nem cópia adicional.
/// </summary>
public sealed unsafe class Vp8Encoder : IVideoEncoder
{
    const int AbiVersion = 23, Realtime = 1, ForceKeyFrame = 1;
    VpxCodecCtx? context;
    VpxCodecEncCfg? config;
    VpxImage? image;
    readonly int width, height;
    int kbps;
    long pts;
    byte[] output = new byte[64 * 1024];

    public string Codec => "vp8";
    public string Name => "vp8";
    public bool Hardware => false;

    public Vp8Encoder(int width, int height, int fps, int kbps)
    {
        this.width = width; this.height = height; this.kbps = Math.Clamp(kbps, 80, 50_000);
        var cores = Environment.ProcessorCount;
        config = new VpxCodecEncCfg();
        var iface = vp8cx.VpxCodecVp8Cx();
        Check(vpx_encoder.VpxCodecEncConfigDefault(iface, config, 0), "configuração");
        config.GW = (uint)width; config.GH = (uint)height;
        config.GTimebase = new VpxRational { Num = 1, Den = 90_000 };
        // Deixa um núcleo para o resto do computador e usa no máximo metade em telas pequenas.
        config.GThreads = (uint)Math.Clamp(width * height >= 1280 * 720 ? cores / 2 + 1 : 2, 1, 8);
        config.GErrorResilient = 1;
        config.GLagInFrames = 0;
        config.RcEndUsage = VpxRcMode.VPX_CBR;
        config.RcTargetBitrate = (uint)this.kbps;
        config.RcMinQuantizer = 4; config.RcMaxQuantizer = 56;
        config.RcUndershootPct = 100; config.RcOvershootPct = 15;
        config.RcBufSz = 600; config.RcBufInitialSz = 400; config.RcBufOptimalSz = 500;
        config.RcDropframeThresh = 0; config.RcResizeAllowed = 0;
        config.KfMode = VpxKfMode.VPX_KF_DISABLED; // quadros-chave só quando pedidos
        context = new VpxCodecCtx();
        Check(vpx_encoder.VpxCodecEncInitVer(context, iface, config, 0, AbiVersion), "inicialização");
        // Positivo alto = mais velocidade; em telas grandes a 30+ quadros a velocidade é o que importa.
        Control(Vp8eEncControlId.VP8E_SET_CPUUSED, fps >= 45 || width > 1920 ? -16 : -12);
        Control(Vp8eEncControlId.VP8E_SET_SCREEN_CONTENT_MODE, 1);
        Control(Vp8eEncControlId.VP8E_SET_STATIC_THRESHOLD, 1);
        Control(Vp8eEncControlId.VP8E_SET_NOISE_SENSITIVITY, 0);
        Control(Vp8eEncControlId.VP8E_SET_TOKEN_PARTITIONS, 2);
        Control(Vp8eEncControlId.VP8E_SET_MAX_INTRA_BITRATE_PCT, 450);
        image = new VpxImage();
    }

    // Os atalhos vpx_codec_control_VP8E_* são funções "inline" do cabeçalho e não existem na DLL: chama-se a função exportada.
    // Ela é variádica; em x64 e ARM64 do Windows um argumento inteiro segue a mesma convenção de um parâmetro fixo.
    [DllImport("vpxmd", CallingConvention = CallingConvention.Cdecl, EntryPoint = "vpx_codec_control_")]
    static extern int CodecControl(IntPtr context, int id, int value);

    void Control(Vp8eEncControlId id, int value)
    {
        var result = CodecControl(context!.__Instance, (int)id, value);
        if (result != 0) throw new InvalidOperationException($"VP8: ajuste {id} recusado ({result}).");
    }

    public ReadOnlyMemory<byte> Encode(VideoFrame frame, int targetKbps, int fps, bool keyFrame)
    {
        if (context is null || config is null) return ReadOnlyMemory<byte>.Empty;
        if (frame.Width != width || frame.Height != height || frame.Layout != FrameLayout.I420) throw new ArgumentException("Quadro incompatível com o codificador.");
        targetKbps = Math.Clamp(targetKbps, 80, 50_000);
        if (Math.Abs(targetKbps - kbps) > kbps / 10)
        {
            kbps = targetKbps; config.RcTargetBitrate = (uint)kbps;
            Check(vpx_encoder.VpxCodecEncConfigSet(context, config), "taxa de bits");
        }
        var duration = (uint)(90_000 / Math.Clamp(fps, 1, 60));
        fixed (byte* data = frame.Data)
        {
            var wrapped = VpxImage.VpxImgWrap(image!, VpxImgFmt.VPX_IMG_FMT_I420, (uint)width, (uint)height, 1, data);
            if (wrapped is null) throw new InvalidOperationException("libvpx recusou o quadro.");
            Check(vpx_encoder.VpxCodecEncode(context, wrapped, pts, duration, keyFrame ? ForceKeyFrame : 0, Realtime), "codificação");
        }
        pts += duration;
        var length = 0;
        void* iterator = null;
        while (true)
        {
            using var packet = vpx_encoder.VpxCodecGetCxData(context, &iterator);
            if (packet is null) break;
            if (packet.Kind != VpxCodecCxPktKind.VPX_CODEC_CX_FRAME_PKT) continue;
            var part = packet.data.frame;
            var size = checked((int)part.Sz);
            if (length + size > output.Length) Array.Resize(ref output, Math.Max(output.Length * 2, length + size));
            Marshal.Copy(part.Buf, output, length, size);
            length += size;
        }
        return new ReadOnlyMemory<byte>(output, 0, length);
    }

    void Check(VpxCodecErrT result, string step)
    {
        if (result != VpxCodecErrT.VPX_CODEC_OK) throw new InvalidOperationException($"libvpx falhou em {step}: {result}");
    }

    public void Dispose()
    {
        if (context is not null) { try { vpx_codec.VpxCodecDestroy(context); } catch (Exception) { } context.Dispose(); context = null; }
        config?.Dispose(); config = null;
        image = null;
    }
}
