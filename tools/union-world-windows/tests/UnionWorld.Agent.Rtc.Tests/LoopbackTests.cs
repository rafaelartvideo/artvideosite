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
