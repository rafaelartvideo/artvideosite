using System.Text.RegularExpressions;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;
using SIPSorceryMedia.Encoders;
using UnionWorld.Agent.Core.Live;
using IceServer = UnionWorld.Agent.Core.Live.IceServer;

namespace UnionWorld.Agent.Rtc;

/// <summary>
/// Lado do computador (respondedor) de uma conexão WebRTC com um canal de dados. O visualizador do CRM (navegador) cria a
/// oferta e o canal; este código responde, troca candidatos ICE (STUN/TURN com credencial temporária) e entrega as mensagens.
/// </summary>
public sealed class SipSorceryPeer : IRtcPeer
{
    RTCPeerConnection? pc;
    RTCDataChannel? channel;
    readonly object gate = new();
    VpxVideoEncoder? encoder;
    long lastKeyFrameAt;
    int encodedWidth, encodedHeight;

    public event Action<string, string?, int?>? LocalCandidate;
    public event Action<string>? StateChanged;
    public event Action<ReadOnlyMemory<byte>>? BinaryMessage;
    public event Action<string>? TextMessage;
    public event Action? ChannelOpened;

    public long BufferedBytes => (long)(channel?.bufferedAmount ?? 0);
    public string? VideoCodec { get; private set; }
    public string? LastVideoError { get; private set; }

    /// <summary>Procura VP8 no trecho de vídeo da oferta; devolve o tipo de payload ou null (o visualizador não aceita vídeo).</summary>
    static int? Vp8PayloadType(string sdp)
    {
        var video = sdp.IndexOf("m=video", StringComparison.Ordinal);
        if (video < 0) return null;
        var rest = sdp[video..];
        var next = rest.IndexOf("\nm=", 1, StringComparison.Ordinal);
        if (next > 0) rest = rest[..next];
        var match = Regex.Match(rest, @"a=rtpmap:(\d+) VP8/90000", RegexOptions.IgnoreCase);
        return match.Success && int.TryParse(match.Groups[1].Value, out var pt) ? pt : null;
    }

    /// <summary>Codifica (VP8, por software) e envia um quadro pela trilha de vídeo. Taxa de bits e quadros-chave periódicos para recuperar perdas.</summary>
    public int SendVideo(RawFrame frame, int targetKbps, int fps)
    {
        RTCPeerConnection? connection; lock (gate) connection = pc;
        if (connection is null || VideoCodec is null) { LastVideoError = "sem conexão ou sem codec"; return 0; }
        if (connection.connectionState != RTCPeerConnectionState.connected) { LastVideoError = "estado " + connection.connectionState; return 0; }
        try
        {
            encoder ??= new VpxVideoEncoder();
            encoder.TargetKbps = (uint)Math.Clamp(targetKbps, 50, 8000);
            var now = Environment.TickCount64;
            if (frame.Width != encodedWidth || frame.Height != encodedHeight || now - lastKeyFrameAt > 3000)
            {
                encoder.ForceKeyFrame(); lastKeyFrameAt = now; encodedWidth = frame.Width; encodedHeight = frame.Height;
            }
            var sample = encoder.EncodeVideo(frame.Width, frame.Height, frame.Bgra, VideoPixelFormatsEnum.Bgra, VideoCodecsEnum.VP8);
            if (sample is null || sample.Length == 0) return 0;
            connection.SendVideo((uint)(90000 / Math.Max(1, fps)), sample);
            return sample.Length;
        }
        catch (Exception e) { LastVideoError = e.GetType().Name + ": " + e.Message; return 0; }
    }

    public async Task<string> AnswerAsync(string offerSdp, IReadOnlyList<IceServer> servers, bool relayOnly, CancellationToken ct)
    {
        var config = new RTCConfiguration
        {
            iceServers = servers.Select(s => new RTCIceServer
            {
                urls = string.Join(",", s.Urls), username = s.Username, credential = s.Credential,
                credentialType = RTCIceCredentialType.password,
            }).ToList(),
            iceTransportPolicy = relayOnly ? RTCIceTransportPolicy.relay : RTCIceTransportPolicy.all,
        };
        var connection = new RTCPeerConnection(config);
        lock (gate) pc = connection;
        connection.onicecandidate += candidate =>
        {
            if (candidate is null || string.IsNullOrEmpty(candidate.candidate)) return;
            LocalCandidate?.Invoke("candidate:" + candidate.candidate, candidate.sdpMid, (int?)candidate.sdpMLineIndex);
        };
        connection.onconnectionstatechange += state =>
        {
            StateChanged?.Invoke(state switch
            {
                RTCPeerConnectionState.connected => "connected",
                RTCPeerConnectionState.failed => "failed",
                RTCPeerConnectionState.closed or RTCPeerConnectionState.disconnected => "closed",
                _ => "connecting",
            });
        };
        connection.ondatachannel += dc =>
        {
            lock (gate) channel = dc;
            dc.onopen += () => ChannelOpened?.Invoke();
            dc.onmessage += (_, type, data) =>
            {
                if (type == DataChannelPayloadProtocols.WebRTC_String || type == DataChannelPayloadProtocols.WebRTC_String_Empty)
                    TextMessage?.Invoke(System.Text.Encoding.UTF8.GetString(data));
                else BinaryMessage?.Invoke(data);
            };
            if (dc.readyState == RTCDataChannelState.open) ChannelOpened?.Invoke();
        };
        if (Vp8PayloadType(offerSdp) is { } payload)
        {
            // O navegador aceita VP8: a tela segue como trilha de vídeo (SRTP); o canal de dados fica só para controle.
            connection.addTrack(new MediaStreamTrack(new VideoFormat(VideoCodecsEnum.VP8, payload), MediaStreamStatusEnum.SendOnly));
            VideoCodec = "vp8";
        }
        var result = connection.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.offer, sdp = offerSdp });
        if (result != SetDescriptionResultEnum.OK) throw new InvalidOperationException("Oferta WebRTC recusada: " + result);
        var answer = connection.createAnswer();
        await connection.setLocalDescription(answer).ConfigureAwait(false);
        return answer.sdp;
    }

    public void AddRemoteCandidate(string candidate, string? sdpMid, int? sdpMLineIndex)
    {
        RTCPeerConnection? connection; lock (gate) connection = pc;
        if (connection is null) return;
        try
        {
            connection.addIceCandidate(new RTCIceCandidateInit { candidate = candidate, sdpMid = sdpMid ?? "0", sdpMLineIndex = (ushort)(sdpMLineIndex ?? 0) });
        }
        catch (Exception) { /* candidato inválido de fora: ignora */ }
    }

    public void SendBinary(ReadOnlyMemory<byte> data)
    {
        RTCDataChannel? dc; lock (gate) dc = channel;
        if (dc is { readyState: RTCDataChannelState.open }) dc.send(data.ToArray());
    }

    public void SendText(string text)
    {
        RTCDataChannel? dc; lock (gate) dc = channel;
        if (dc is { readyState: RTCDataChannelState.open }) dc.send(text);
    }

    public PeerStats Stats()
    {
        RTCPeerConnection? connection; lock (gate) connection = pc;
        if (connection is null) return new PeerStats("unknown", null, null, 0, "new");
        string? local = null, remote = null;
        try
        {
            var entry = connection.GetRtpChannel()?.NominatedEntry;
            local = entry?.LocalCandidate?.type.ToString(); remote = entry?.RemoteCandidate?.type.ToString();
        }
        catch (Exception) { }
        var path = local == "relay" || remote == "relay" ? "relay" : local is null ? "unknown" : "direct";
        return new PeerStats(path, local, remote, 0, connection.iceConnectionState.ToString());
    }

    public ValueTask DisposeAsync()
    {
        RTCPeerConnection? connection; lock (gate) { connection = pc; pc = null; channel = null; }
        try { connection?.Close("fim da transmissão"); } catch (Exception) { }
        try { encoder?.Dispose(); } catch (Exception) { }
        encoder = null;
        return ValueTask.CompletedTask;
    }
}

public sealed class SipSorceryPeerFactory : IRtcPeerFactory
{
    public IRtcPeer Create() => new SipSorceryPeer();
}
