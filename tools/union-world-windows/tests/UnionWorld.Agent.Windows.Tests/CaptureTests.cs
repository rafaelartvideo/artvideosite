using System.Diagnostics;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;
using SIPSorceryMedia.Encoders;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Rtc;
using UnionWorld.Agent.Windows;
using Xunit;
using IceServer = UnionWorld.Agent.Core.Live.IceServer;

namespace UnionWorld.Agent.Windows.Tests;

/// <summary>Testes que usam a tela real do computador onde rodam (precisam de sessão interativa desbloqueada). Sem monitor, são ignorados.</summary>
public class CaptureTests
{
    // No CI (runner sem monitor real) estes testes de tela ficam de fora; localmente rodam na sessão interativa.
    static bool HasScreen => Environment.GetEnvironmentVariable("CI") is null && System.Windows.Forms.Screen.AllScreens.Length > 0 && Environment.UserInteractive;

    static bool NotBlack(RawFrame f)
    {
        var distinct = new HashSet<int>();
        for (var i = 0; i < f.Bgra.Length; i += 4 * 97) distinct.Add(f.Bgra[i] | (f.Bgra[i + 1] << 8) | (f.Bgra[i + 2] << 16));
        return distinct.Count > 2;
    }

    [Fact]
    public void Wgc_captura_o_monitor_com_conteudo_e_respeita_a_largura_pedida()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        var frame = capture.CaptureRaw(0, 960);
        Assert.NotNull(frame);
        Assert.Equal("wgc", capture.Backend);
        Assert.Equal(1, capture.ActiveSessions);
        Assert.True(frame!.Width is >= 160 and <= 960, "largura " + frame.Width);
        Assert.Equal(frame.Width * frame.Height * 4, frame.Bgra.Length);
        Assert.True(NotBlack(frame), "a imagem capturada está uniforme (preta?)");
        capture.Release();
        Assert.Equal(0, capture.ActiveSessions);
    }

    [Fact]
    public void Sessao_wgc_e_liberada_sozinha_sem_uso()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService { IdleAfter = TimeSpan.FromMilliseconds(300) };
        Assert.NotNull(capture.CaptureRaw(0, 640));
        var end = DateTime.UtcNow.AddSeconds(10);
        while (capture.ActiveSessions > 0 && DateTime.UtcNow < end) Thread.Sleep(100);
        Assert.Equal(0, capture.ActiveSessions);
    }

    [Fact]
    public void Gdi_continua_funcionando_como_plano_b_e_gera_jpeg()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService { ForceGdi = true };
        Assert.Equal("gdi", capture.Backend);
        var jpeg = capture.Capture(0, 800, 60);
        Assert.NotNull(jpeg);
        Assert.Equal(0xff, jpeg!.Jpeg[0]); Assert.Equal(0xd8, jpeg.Jpeg[1]);
        Assert.Equal(0, capture.ActiveSessions);
    }

    [Fact]
    public void Captura_wgc_em_jpeg_para_capturas_agendadas()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        var jpeg = capture.Capture(0, 1280, 60);
        Assert.NotNull(jpeg);
        Assert.Equal(0xff, jpeg!.Jpeg[0]); Assert.Equal(0xd8, jpeg.Jpeg[1]);
        Assert.True(jpeg.Jpeg.Length > 5_000);
    }

    /// <summary>Mede captura (WGC) + codificação VP8 por combinação de largura e quadros/s, e cada monitor; imprime a tabela (MEDIDA ...) para a documentação.</summary>
    [Fact]
    public void Medicao_de_desempenho_por_resolucao_fps_e_monitor()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        var monitors = capture.Monitors();
        var cores = Environment.ProcessorCount;
        foreach (var monitor in monitors.Select(m => m.Index))
        foreach (var (width, fps, kbps) in new[] { (640, 5, 300), (960, 10, 700), (1280, 10, 1500), (1280, 15, 1500), (1920, 15, 3000) })
        {
            using var encoder = new VpxVideoEncoder { TargetKbps = (uint)kbps };
            var process = Process.GetCurrentProcess(); var cpu0 = process.TotalProcessorTime; var clock = Stopwatch.StartNew();
            long bytes = 0; var frames = 0; var ms = new List<double>();
            while (clock.Elapsed < TimeSpan.FromSeconds(4))
            {
                var tick = Stopwatch.StartNew();
                var raw = capture.CaptureRaw(monitor, width);
                if (raw is not null) { var data = encoder.EncodeVideo(raw.Width, raw.Height, raw.Bgra, VideoPixelFormatsEnum.Bgra, VideoCodecsEnum.VP8); bytes += data?.Length ?? 0; frames++; ms.Add(tick.Elapsed.TotalMilliseconds); }
                var wait = 1000 / fps - (int)tick.ElapsedMilliseconds; if (wait > 0) Thread.Sleep(wait);
            }
            process.Refresh();
            var cpuPct = (process.TotalProcessorTime - cpu0).TotalMilliseconds / clock.ElapsedMilliseconds * 100; // % de um núcleo
            Console.WriteLine($"MEDIDA monitor={monitor} {width}px {fps}fps alvo={kbps}kbps => quadros={frames} real={bytes * 8 / 1000 / 4}kbps ms/quadro={(ms.Count > 0 ? ms.Average() : 0):F1} cpu={cpuPct:F1}% de um núcleo ({cores} núcleos) ram={process.WorkingSet64 / 1048576}MB");
            Assert.True(frames > 0);
        }
        capture.Release();
        Assert.Equal(0, capture.ActiveSessions);
    }

    [Fact]
    public void Monitor_inexistente_devolve_nulo()
    {
        using var capture = new ScreenCaptureService();
        Assert.Null(capture.CaptureRaw(7, 640));
        Assert.Null(capture.Capture(-1, 640, 50));
    }

    /// <summary>
    /// Tela real → WGC → VP8 (libvpx) → trilha de vídeo WebRTC → navegador simulado, no mesmo computador. Mede taxa de quadros efetiva,
    /// bytes e CPU do processo. É loopback: não prova transmissão entre computadores físicos.
    /// </summary>
    [Fact(Timeout = 120000)]
    public async Task Tela_real_vira_video_vp8_e_o_visualizador_decodifica_com_metricas()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        await using var device = new SipSorceryPeer();
        var viewer = new RTCPeerConnection(new RTCConfiguration());
        viewer.addTrack(new MediaStreamTrack(new VideoFormat(VideoCodecsEnum.VP8, 96), MediaStreamStatusEnum.RecvOnly));
        await viewer.createDataChannel("uw", new RTCDataChannelInit { ordered = true });
        var decoder = new VpxVideoEncoder(); var decodedFrames = 0; var width = 0; var height = 0;
        viewer.OnVideoFrameReceived += (_, _, frame, _) =>
        {
            foreach (var image in decoder.DecodeVideo(frame, VideoPixelFormatsEnum.Bgr, VideoCodecsEnum.VP8)) { Interlocked.Increment(ref decodedFrames); width = (int)image.Width; height = (int)image.Height; }
        };
        var opened = new TaskCompletionSource(); device.ChannelOpened += () => opened.TrySetResult();
        device.LocalCandidate += (c, mid, idx) => viewer.addIceCandidate(new RTCIceCandidateInit { candidate = c, sdpMid = mid ?? "0", sdpMLineIndex = (ushort)(idx ?? 0) });
        viewer.onicecandidate += c => { if (c is not null) device.AddRemoteCandidate("candidate:" + c.candidate, c.sdpMid, c.sdpMLineIndex); };
        var offer = viewer.createOffer(); await viewer.setLocalDescription(offer);
        var answer = await device.AnswerAsync(offer.sdp, Array.Empty<IceServer>(), false, default);
        viewer.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.answer, sdp = answer });
        await opened.Task.WaitAsync(TimeSpan.FromSeconds(30));

        var process = Process.GetCurrentProcess(); var cpu0 = process.TotalProcessorTime; var clock = Stopwatch.StartNew();
        long bytes = 0; var sent = 0;
        while (clock.Elapsed < TimeSpan.FromSeconds(5))
        {
            var raw = capture.CaptureRaw(0, 1280);
            if (raw is null) { await Task.Delay(50); continue; }
            var n = device.SendVideo(raw, 1500, 10);
            if (n > 0) { bytes += n; sent++; }
            await Task.Delay(100);
        }
        await Task.Delay(500);
        process.Refresh();
        var cpuPct = (process.TotalProcessorTime - cpu0).TotalMilliseconds / clock.ElapsedMilliseconds / Environment.ProcessorCount * 100;
        Console.WriteLine($"MEDIDA wgc->vp8: enviados={sent} decodificados={decodedFrames} {width}x{height} kbps={bytes * 8 / 1000 / 5} cpu={cpuPct:F1}% (loopback)");
        Assert.True(sent >= 10, "poucos quadros enviados: " + sent);
        Assert.True(decodedFrames >= 5, "poucos quadros decodificados: " + decodedFrames);
        Assert.True(width > 0 && height > 0);
        viewer.Close("fim");
    }
}
