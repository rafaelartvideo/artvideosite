using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

public sealed record MonitorInfo(int Index, string Name, int Width, int Height, bool Primary);

/// <summary>Um quadro já reduzido e codificado em JPEG. <paramref name="Changed"/> é falso quando a tela não mudou desde o último quadro.</summary>
public sealed record ScreenFrame(byte[] Jpeg, int Width, int Height, bool Changed);

/// <summary>Captura de tela (Windows: Graphics Capture ou GDI). Retorna null quando a tela não está disponível (sessão bloqueada, área protegida).</summary>
public interface IScreenCapture
{
    IReadOnlyList<MonitorInfo> Monitors();
    ScreenFrame? Capture(int monitorIndex, int maxWidth, int quality);
    /// <summary>Nome do mecanismo em uso (wgc ou gdi), para o diagnóstico.</summary>
    string Backend { get; }
}

/// <summary>Aviso permanente e visível no computador enquanto a tela está sendo transmitida.</summary>
public interface ISharingIndicator
{
    void Show(string viewer, string notice);
    void Hide();
}

public sealed record IceServer(IReadOnlyList<string> Urls, string? Username, string? Credential);

public sealed record PeerStats(string Path, string? LocalType, string? RemoteType, double RttMs, string IceState);

/// <summary>Conexão WebRTC do lado do computador (respondedor). A implementação usa SIPSorcery; os testes usam um falso.</summary>
public interface IRtcPeer : IAsyncDisposable
{
    event Action<string, string?, int?>? LocalCandidate; // candidato, sdpMid, sdpMLineIndex
    event Action<string>? StateChanged; // connecting | connected | failed | closed
    event Action<ReadOnlyMemory<byte>>? BinaryMessage;
    event Action<string>? TextMessage;
    event Action? ChannelOpened;
    Task<string> AnswerAsync(string offerSdp, IReadOnlyList<IceServer> servers, bool relayOnly, CancellationToken ct);
    void AddRemoteCandidate(string candidate, string? sdpMid, int? sdpMLineIndex);
    void SendBinary(ReadOnlyMemory<byte> data);
    void SendText(string text);
    long BufferedBytes { get; }
    PeerStats Stats();
}

public interface IRtcPeerFactory
{
    IRtcPeer Create();
}

/// <summary>Estado da transmissão exibido no status do agente e no diagnóstico.</summary>
public sealed record LiveStatus(bool Active, string? Viewer, string? Path, double RttMs, int Fps, int Kbps, int Width, string? Note);

public static class JsonExt
{
    public static string? Str(this JsonNode? node, string key) => node?[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    public static int? Int(this JsonNode? node, string key) => node?[key] is JsonValue v && v.TryGetValue<int>(out var i) ? i : null;
}
