using System.Text.RegularExpressions;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;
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

    public event Action<string, string?, int?>? LocalCandidate;
    public event Action<string>? StateChanged;
    public event Action<ReadOnlyMemory<byte>>? BinaryMessage;
    public event Action<string>? TextMessage;
    public event Action? ChannelOpened;

    public long BufferedBytes => (long)(channel?.bufferedAmount ?? 0);
    public string? VideoCodec { get; private set; }
    public string? LastVideoError { get; private set; }

    static string VideoSection(string sdp)
    {
        var video = sdp.IndexOf("m=video", StringComparison.Ordinal);
        if (video < 0) return "";
        var rest = sdp[video..];
        var next = rest.IndexOf("\nm=", 1, StringComparison.Ordinal);
        return next > 0 ? rest[..next] : rest;
    }

    /// <summary>Tipo de payload do VP8 na oferta, ou null.</summary>
    internal static int? Vp8PayloadType(string sdp)
    {
        var match = Regex.Match(VideoSection(sdp), @"a=rtpmap:(\d+) VP8/90000", RegexOptions.IgnoreCase);
        return match.Success && int.TryParse(match.Groups[1].Value, out var pt) ? pt : null;
    }

    /// <summary>
    /// H.264 da oferta: exige packetization-mode=1 e perfil baseline (42....) , que é o que os codificadores produzem aqui; prefere o
    /// constrained baseline (42e0). Devolve o payload e o fmtp a repetir na resposta.
    /// </summary>
    internal static (int Payload, string Fmtp)? H264PayloadType(string sdp)
    {
        var section = VideoSection(sdp);
        (int, string)? fallback = null;
        foreach (Match map in Regex.Matches(section, @"a=rtpmap:(\d+) H264/90000", RegexOptions.IgnoreCase))
        {
            var pt = int.Parse(map.Groups[1].Value);
            var fmtp = Regex.Match(section, @"a=fmtp:" + pt + @" ([^\r\n]+)");
            if (!fmtp.Success || !fmtp.Groups[1].Value.Contains("packetization-mode=1")) continue;
            var profile = Regex.Match(fmtp.Groups[1].Value, "profile-level-id=([0-9a-fA-F]{6})");
            if (!profile.Success || !profile.Groups[1].Value.StartsWith("42", StringComparison.Ordinal)) continue;
            if (profile.Groups[1].Value.StartsWith("42e0", StringComparison.OrdinalIgnoreCase)) return (pt, fmtp.Groups[1].Value.Trim());
            fallback ??= (pt, fmtp.Groups[1].Value.Trim());
        }
        return fallback;
    }

    /// <summary>Envia um quadro já codificado pela trilha de vídeo.</summary>
    public int SendSample(ReadOnlyMemory<byte> sample, TimeSpan duration)
    {
        RTCPeerConnection? connection; lock (gate) connection = pc;
        if (connection is null || VideoCodec is null) { LastVideoError = "sem conexão ou sem codec"; return 0; }
        if (connection.connectionState != RTCPeerConnectionState.connected) { LastVideoError = "estado " + connection.connectionState; return 0; }
        try
        {
            var units = (uint)Math.Clamp(duration.TotalSeconds * 90_000, 1, 900_000);
            connection.SendVideo(units, sample.ToArray());
            return sample.Length;
        }
        catch (Exception e) { LastVideoError = e.GetType().Name + ": " + e.Message; return 0; }
    }

    public async Task<string> AnswerAsync(string offerSdp, IReadOnlyList<IceServer> servers, bool relayOnly, IReadOnlyList<string> codecs, CancellationToken ct)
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
        // O primeiro codec nosso que o navegador aceitar vira a trilha de vídeo (SRTP); sem nenhum, o canal de dados leva JPEG.
        foreach (var codec in codecs)
        {
            VideoFormat? format = codec switch
            {
                "h264" when H264PayloadType(offerSdp) is { } h => new VideoFormat(VideoCodecsEnum.H264, h.Payload, 90000, h.Fmtp),
                "vp8" when Vp8PayloadType(offerSdp) is { } v => new VideoFormat(VideoCodecsEnum.VP8, v),
                _ => null,
            };
            if (format is not { } chosen) continue;
            connection.addTrack(new MediaStreamTrack(chosen, MediaStreamStatusEnum.SendOnly));
            VideoCodec = codec;
            break;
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
        return ValueTask.CompletedTask;
    }
}

public sealed class SipSorceryPeerFactory : IRtcPeerFactory
{
    public IRtcPeer Create() => new SipSorceryPeer();
}
