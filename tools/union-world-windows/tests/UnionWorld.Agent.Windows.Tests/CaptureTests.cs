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
        capture.Prefer("wgc");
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
        using var capture = new ScreenCaptureService();
        capture.Prefer("gdi");
        Assert.Equal("gdi", capture.Backend);
        var jpeg = capture.Capture(0, 800, 60);
        Assert.NotNull(jpeg);
        Assert.Equal(0xff, jpeg!.Jpeg[0]); Assert.Equal(0xd8, jpeg.Jpeg[1]);
        Assert.Equal(0, capture.ActiveSessions);
    }

    [Theory]
    [InlineData("wgc")]
    [InlineData("dxgi")]
    [InlineData("gdi")]
    public void Cada_mecanismo_entrega_a_tela_nas_duas_disposicoes_e_na_resolucao_nativa(string mechanism)
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService(Console.WriteLine);
        capture.Prefer(mechanism);
        var frame = new VideoFrame(FrameLayout.Nv12);
        Assert.True(capture.CaptureInto(0, 0, frame, out var changed));
        Assert.True(changed);
        Assert.Equal(mechanism, capture.Backend);
        Console.WriteLine($"MEDIDA {mechanism} borda_do_windows={capture.SystemBorder}");
        var monitor = capture.Monitors()[0];
        Assert.Equal((monitor.Width & ~1, monitor.Height & ~1), (frame.Width, frame.Height));
        Assert.True(frame.Data.Take(frame.Width * frame.Height).Distinct().Count() > 2, "imagem uniforme");
        var small = new VideoFrame(FrameLayout.I420);
        Assert.True(capture.CaptureInto(0, 1280, small, out _));
        Assert.Equal(1280, small.Width);
        capture.Release();
        Assert.Equal(0, capture.ActiveSessions);
        // Recriada várias vezes: o PRIMEIRO quadro de cada fonte nova já tem de ser a tela (uma captura agendada pede um só).
        for (var i = 0; i < 6; i++)
        {
            var first = capture.CaptureRaw(0, 640);
            Assert.NotNull(first);
            Assert.True(NotBlack(first!), $"primeiro quadro uniforme na recriação {i}");
            capture.Release();
        }
    }

    [Fact]
    public void Trocar_o_mecanismo_durante_o_uso_vale_no_quadro_seguinte()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        var frame = new VideoFrame(FrameLayout.Nv12);
        foreach (var mechanism in new[] { "dxgi", "gdi", "wgc", "dxgi" })
        {
            capture.Prefer(mechanism);
            Assert.True(capture.CaptureInto(0, 960, frame, out var changed));
            Assert.True(changed);
            Assert.Equal(mechanism, capture.Backend);
        }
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

    /// <summary>
    /// Mede captura com conversão e a codificação (VP8 e H.264 disponíveis) por resolução, com a tela real; imprime a tabela (MEDIDA ...).
    /// </summary>
    [Fact]
    public void Medicao_de_captura_conversao_e_codificacao_por_resolucao()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        var factory = new VideoEncoderFactory((w, h, f, k) => new Vp8Encoder(w, h, f, k));
        var codecs = factory.Support.H264 ? new[] { "vp8", "h264" } : new[] { "vp8" };
        foreach (var codec in codecs)
        foreach (var width in new[] { 1280, 0 })
        {
            var frame = new VideoFrame(factory.LayoutFor(codec));
            Assert.True(capture.CaptureInto(0, width, frame, out _));
            using var encoder = factory.Create(codec, true, frame.Width, frame.Height, 30, 8000);
            var capturing = new List<double>(); var encoding = new List<double>(); long bytes = 0; var clock = Stopwatch.StartNew();
            while (clock.Elapsed < TimeSpan.FromSeconds(3))
            {
                var t = Stopwatch.GetTimestamp();
                Assert.True(capture.CaptureInto(0, width, frame, out _));
                capturing.Add(Stopwatch.GetElapsedTime(t).TotalMilliseconds);
                t = Stopwatch.GetTimestamp();
                bytes += encoder.Encode(frame, 8000, 30, false).Length; // codifica mesmo sem mudança: mede o custo por quadro
                encoding.Add(Stopwatch.GetElapsedTime(t).TotalMilliseconds);
                Thread.Sleep(5);
            }
            Console.WriteLine($"MEDIDA {encoder.Name} {frame.Width}x{frame.Height} captura+conversão={capturing.Average():F1}ms codificação={encoding.Average():F1}ms quadros={encoding.Count} kbps={bytes * 8 / 1000 / 3}");
        }
        capture.Release();
        Assert.Equal(0, capture.ActiveSessions);
    }

    [Theory]
    [InlineData(640, 360)]
    [InlineData(1920, 1080)]
    [InlineData(1080, 1920)]
    public void H264_gera_annex_b_com_sps_pps_no_quadro_chave(int width, int height)
    {
        var log = new List<string>();
        var factory = new VideoEncoderFactory((w, h, f, k) => new Vp8Encoder(w, h, f, k), log.Add);
        if (!factory.Support.H264) { Console.WriteLine("MEDIDA sem H.264: " + string.Join(" | ", log)); return; } // computador sem Media Foundation H.264: o agente usa VP8
        using var encoder = factory.Create("h264", false, width, height, 30, 4000);
        var frame = new VideoFrame(FrameLayout.Nv12);
        frame.Ensure(width, height, FrameLayout.Nv12);
        var produced = new List<byte[]>();
        for (var i = 0; i < 30; i++)
        {
            for (var p = 0; p < width * height; p += 7) frame.Data[p] = (byte)(p + i * 13);
            var data = encoder.Encode(frame, 4000, 30, i == 0 || i == 20).ToArray();
            if (data.Length > 0) produced.Add(data);
        }
        Assert.True(produced.Count >= 25, "o codificador atrasou quadros demais: " + produced.Count);
        static HashSet<int> Nals(byte[] d) { var set = new HashSet<int>(); for (var i = 0; i + 3 < d.Length; i++) if (d[i] == 0 && d[i + 1] == 0 && d[i + 2] == 1) set.Add(d[i + 3] & 0x1f); return set; }
        var keys = produced.Where(d => Nals(d).Contains(5)).ToList();
        Assert.True(keys.Count >= 2, "quadro-chave pedido não foi gerado");
        Assert.All(keys, k => { Assert.Contains(7, Nals(k)); Assert.Contains(8, Nals(k)); });
    }

    [Fact]
    public void Captura_direta_para_o_codificador_respeita_a_largura_e_avisa_quando_nada_mudou()
    {
        if (!HasScreen) return;
        using var capture = new ScreenCaptureService();
        var frame = new VideoFrame(FrameLayout.I420);
        Assert.True(capture.CaptureInto(0, 960, frame, out var changed));
        Assert.True(changed);
        Assert.True(frame.Width is >= 160 and <= 960);
        Assert.Equal(frame.Width * frame.Height * 3 / 2, frame.Data.Length);
        Assert.True(frame.Data.Take(frame.Width * frame.Height).Distinct().Count() > 2, "imagem uniforme");
        var native = new VideoFrame(FrameLayout.Nv12);
        Assert.True(capture.CaptureInto(0, 0, native, out _));
        var monitor = capture.Monitors()[0];
        Assert.Equal((monitor.Width & ~1, monitor.Height & ~1), (native.Width, native.Height));
    }

    [Theory]
    [InlineData("../../Windows/System32/a.exe", "a.exe")]
    [InlineData("C:\\temp\\relatorio final.pdf", "relatorio final.pdf")]
    [InlineData("..", "arquivo_")]
    [InlineData("CON", "arquivo_CON")]
    public void Nome_de_arquivo_recebido_nao_sai_da_pasta(string input, string expected) => Assert.Equal(expected, WindowsFiles.Sanitize(input));

    [Fact]
    public void Coordenadas_do_mouse_viram_a_area_virtual_inteira_sem_sair_do_monitor()
    {
        var left = new MonitorInfo(1, "B", 1920, 1080, false, -1920, 0);
        Assert.Equal((0, 0), RemoteInput.Absolutize(0, 0, left, -1920, 0, 3840, 1080));
        var (x, y) = RemoteInput.Absolutize(5, 5, left, -1920, 0, 3840, 1080); // fora de 0..1 é limitado ao próprio monitor
        Assert.InRange(x, 32700, 32768);
        Assert.Equal(65535, y);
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
        var answer = await device.AnswerAsync(offer.sdp, Array.Empty<IceServer>(), false, new[] { "vp8" }, default);
        viewer.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.answer, sdp = answer });
        await opened.Task.WaitAsync(TimeSpan.FromSeconds(30));

        var process = Process.GetCurrentProcess(); var cpu0 = process.TotalProcessorTime; var clock = Stopwatch.StartNew();
        long bytes = 0; var sent = 0;
        var target = new VideoFrame(FrameLayout.I420);
        Vp8Encoder? encoder = null;
        try
        {
            while (clock.Elapsed < TimeSpan.FromSeconds(5))
            {
                if (!capture.CaptureInto(0, 1280, target, out _)) { await Task.Delay(50); continue; }
                encoder ??= new Vp8Encoder(target.Width, target.Height, 10, 1500);
                var n = device.SendSample(encoder.Encode(target, 1500, 10, sent == 0), TimeSpan.FromMilliseconds(100));
                if (n > 0) { bytes += n; sent++; }
                await Task.Delay(100);
            }
        }
        finally { encoder?.Dispose(); }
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
