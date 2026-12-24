using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Ordem de escolha: H.264 por hardware, H.264 por software, VP8 por software. O que o computador oferece é descoberto codificando um quadro
/// de teste de verdade, uma vez, e não apenas pela lista que o Windows informa.
/// </summary>
public sealed class VideoEncoderFactory : IVideoEncoderFactory
{
    readonly Func<int, int, int, int, IVideoEncoder> vp8;
    readonly Lazy<VideoSupport> support;
    readonly Action<string> log;
    bool hardwareBroken;

    public VideoEncoderFactory(Func<int, int, int, int, IVideoEncoder> vp8, Action<string>? log = null)
    {
        this.vp8 = vp8; this.log = log ?? (_ => { });
        support = new Lazy<VideoSupport>(() => new VideoSupport(Probe(false), Probe(true)));
    }

    public VideoSupport Support => support.Value;
    public FrameLayout LayoutFor(string codec) => codec == "h264" ? FrameLayout.Nv12 : FrameLayout.I420;

    public IVideoEncoder Create(string codec, bool allowHardware, int width, int height, int fps, int kbps)
    {
        if (codec != "h264") return vp8(width, height, fps, kbps);
        if (allowHardware && !hardwareBroken && Support.H264Hardware)
        {
            try { return H264Encoder.Create(width, height, fps, kbps, true); }
            catch (Exception e) when (e is not OutOfMemoryException) { hardwareBroken = true; log("codificador de hardware indisponível: " + e.Message); }
        }
        return H264Encoder.Create(width, height, fps, kbps, false);
    }

    /// <summary>Em thread própria: o Media Foundation precisa de apartamento COM multithread.</summary>
    bool Probe(bool hardware)
    {
        var ok = false;
        var thread = new Thread(() =>
        {
            try
            {
                using var encoder = H264Encoder.Create(640, 360, 30, 1000, hardware);
                var frame = new VideoFrame(FrameLayout.Nv12); frame.Ensure(640, 360, FrameLayout.Nv12);
                Array.Fill(frame.Data, (byte)128);
                for (var i = 0; i < 10 && !ok; i++) ok = encoder.Encode(frame, 1000, 30, i == 0).Length > 0;
            }
            catch (Exception e) when (e is not OutOfMemoryException) { log($"H.264 {(hardware ? "hardware" : "software")} indisponível: {e.Message}"); }
        }) { IsBackground = true, Name = "uw-probe" };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start(); thread.Join(TimeSpan.FromSeconds(15));
        return ok;
    }
}
