using SIPSorcery.Net;
using UnionWorld.Agent.Core.Live;
using IceServer = UnionWorld.Agent.Core.Live.IceServer;
using UnionWorld.Agent.Rtc;
using Xunit;

namespace UnionWorld.Agent.Rtc.Tests;

public class LoopbackTests
{
    /// <summary>
    /// Navegador simulado (oferta + canal de dados) conversando com o respondedor do computador, ambos em localhost:
    /// valida sinalização SDP/ICE, abertura do canal, quadros em blocos, confirmações e a identificação do caminho direto.
    /// </summary>
    [Fact(Timeout = 60000)]
    public async Task Quadros_chegam_ao_visualizador_e_confirmacoes_voltam_pelo_canal_de_dados()
    {
        await using var device = new SipSorceryPeer();
        var viewer = new RTCPeerConnection(new RTCConfiguration());
        var channel = await viewer.createDataChannel("uw", new RTCDataChannelInit { ordered = true });
        var opened = new TaskCompletionSource(); var connected = new TaskCompletionSource();
        var deviceOpened = new TaskCompletionSource(); var deviceText = new TaskCompletionSource<string>();
        var frames = new TaskCompletionSource<FrameAssembler.Frame>(); var assembler = new FrameAssembler();
        var hello = new TaskCompletionSource<string>();
        channel.onopen += () => opened.TrySetResult();
        channel.onmessage += (_, type, data) =>
        {
            if (type == DataChannelPayloadProtocols.WebRTC_String) hello.TrySetResult(System.Text.Encoding.UTF8.GetString(data));
            else if (assembler.Add(data) is { } frame) frames.TrySetResult(frame);
        };
        viewer.onconnectionstatechange += s => { if (s == RTCPeerConnectionState.connected) connected.TrySetResult(); };
        device.ChannelOpened += () => deviceOpened.TrySetResult();
        device.TextMessage += t => deviceText.TrySetResult(t);

        // sinalização: candidatos do computador vão ao navegador e vice-versa
        device.LocalCandidate += (c, mid, idx) => viewer.addIceCandidate(new RTCIceCandidateInit { candidate = c, sdpMid = mid ?? "0", sdpMLineIndex = (ushort)(idx ?? 0) });
        viewer.onicecandidate += c => { if (c is not null) device.AddRemoteCandidate("candidate:" + c.candidate, c.sdpMid, c.sdpMLineIndex); };

        var offer = viewer.createOffer();
        await viewer.setLocalDescription(offer);
        var answerSdp = await device.AnswerAsync(offer.sdp, Array.Empty<IceServer>(), false, default);
        Assert.Equal(SetDescriptionResultEnum.OK, viewer.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.answer, sdp = answerSdp }));

        await opened.Task.WaitAsync(TimeSpan.FromSeconds(30));
        await deviceOpened.Task.WaitAsync(TimeSpan.FromSeconds(30));

        var jpeg = new byte[60_000]; new Random(5).NextBytes(jpeg); jpeg[0] = 0xff; jpeg[1] = 0xd8;
        foreach (var chunk in FrameProtocol.Split(77, jpeg, 1280, 720)) device.SendBinary(chunk);
        device.SendText(ControlMessages.Hello(2, 0, "aviso", "jpeg"));
        var frame = await frames.Task.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(jpeg, frame.Jpeg); Assert.Equal(77u, frame.FrameId);
        Assert.Contains("hello", await hello.Task.WaitAsync(TimeSpan.FromSeconds(30)));

        channel.send("{\"t\":\"ack\",\"id\":77}");
        Assert.Equal("ack", ControlMessages.ParseViewer(await deviceText.Task.WaitAsync(TimeSpan.FromSeconds(30)))?.Type);

        var stats = device.Stats();
        Assert.Equal("direct", stats.Path);
        viewer.Close("fim");
    }
}

public class VideoLoopbackTests
{
    static byte[] Pattern(int w, int h, int seed)
    {
        var data = new byte[w * h * 4];
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++)
        {
            var i = (y * w + x) * 4;
            data[i] = (byte)((x + seed * 7) & 0xff); data[i + 1] = (byte)((y * 2) & 0xff); data[i + 2] = (byte)(((x ^ y) + seed) & 0xff); data[i + 3] = 255;
        }
        return data;
    }

    /// <summary>
    /// Navegador simulado pede vídeo VP8 (recvonly) + canal de dados. O computador deve negociar a trilha, codificar quadros BGRA em VP8 (libvpx)
    /// e o visualizador deve receber e decodificar quadros com a resolução enviada. É loopback no mesmo computador: valida negociação e codec,
    /// não a transmissão entre máquinas físicas.
    /// </summary>
    [Fact(Timeout = 90000)]
    public async Task Trilha_de_video_vp8_e_negociada_codificada_e_decodificada_pelo_visualizador()
    {
        await using var device = new SipSorceryPeer();
        var viewer = new RTCPeerConnection(new RTCConfiguration());
        viewer.addTrack(new MediaStreamTrack(new SIPSorceryMedia.Abstractions.VideoFormat(SIPSorceryMedia.Abstractions.VideoCodecsEnum.VP8, 96), MediaStreamStatusEnum.RecvOnly));
        var channel = await viewer.createDataChannel("uw", new RTCDataChannelInit { ordered = true });
        var deviceOpened = new TaskCompletionSource();
        var decoded = new TaskCompletionSource<(int W, int H)>();
        var decoder = new SIPSorceryMedia.Encoders.VpxVideoEncoder();
        var received = 0;
        viewer.OnVideoFrameReceived += (_, __, frame, format) =>
        {
            Interlocked.Increment(ref received);
            foreach (var image in decoder.DecodeVideo(frame, SIPSorceryMedia.Abstractions.VideoPixelFormatsEnum.Bgr, SIPSorceryMedia.Abstractions.VideoCodecsEnum.VP8))
                decoded.TrySetResult(((int)image.Width, (int)image.Height));
        };
        device.ChannelOpened += () => deviceOpened.TrySetResult();
        device.LocalCandidate += (c, mid, idx) => viewer.addIceCandidate(new RTCIceCandidateInit { candidate = c, sdpMid = mid ?? "0", sdpMLineIndex = (ushort)(idx ?? 0) });
        viewer.onicecandidate += c => { if (c is not null) device.AddRemoteCandidate("candidate:" + c.candidate, c.sdpMid, c.sdpMLineIndex); };

        var offer = viewer.createOffer();
        await viewer.setLocalDescription(offer);
        var answerSdp = await device.AnswerAsync(offer.sdp, Array.Empty<IceServer>(), false, default);
        Assert.Equal("vp8", device.VideoCodec);
        Assert.Equal(SetDescriptionResultEnum.OK, viewer.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.answer, sdp = answerSdp }));
        await deviceOpened.Task.WaitAsync(TimeSpan.FromSeconds(30));

        var sentBytes = 0;
        for (var i = 0; i < 40 && !decoded.Task.IsCompleted; i++)
        {
            sentBytes += device.SendVideo(new RawFrame(Pattern(640, 360, i), 640, 360, true), 600, 10);
            await Task.Delay(100);
        }
        var size = await decoded.Task.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.Equal((640, 360), size);
        Assert.True(sentBytes > 0 && received > 0);
        viewer.Close("fim");
    }

    [Fact(Timeout = 60000)]
    public async Task Visualizador_sem_video_nao_recebe_trilha_e_o_computador_cai_no_jpeg()
    {
        await using var device = new SipSorceryPeer();
        var viewer = new RTCPeerConnection(new RTCConfiguration());
        await viewer.createDataChannel("uw", new RTCDataChannelInit { ordered = true });
        var offer = viewer.createOffer();
        await viewer.setLocalDescription(offer);
        await device.AnswerAsync(offer.sdp, Array.Empty<IceServer>(), false, default);
        Assert.Null(device.VideoCodec);
        Assert.Equal(0, device.SendVideo(new RawFrame(new byte[16 * 16 * 4], 16, 16, true), 300, 5));
        viewer.Close("fim");
    }
}
