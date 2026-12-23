using SIPSorcery.Net;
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
