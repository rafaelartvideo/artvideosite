using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

/// <summary>Monitor em pixels físicos. Left/Top posicionam o monitor na área de trabalho virtual.</summary>
public sealed record MonitorInfo(int Index, string Name, int Width, int Height, bool Primary, int Left = 0, int Top = 0, int Dpi = 96, int RefreshHz = 0);

/// <summary>Um quadro já reduzido e codificado em JPEG. <paramref name="Changed"/> é falso quando a tela não mudou desde o último quadro.</summary>
public sealed record ScreenFrame(byte[] Jpeg, int Width, int Height, bool Changed);

/// <summary>Quadro sem compressão (BGRA, 4 bytes por pixel) já reduzido, entregue ao codificador de vídeo.</summary>
public sealed record RawFrame(byte[] Bgra, int Width, int Height, bool Changed);

/// <summary>Captura de tela (Windows: Graphics Capture, DXGI Desktop Duplication ou GDI). Retorna null quando a tela não está disponível (sessão bloqueada, área protegida).</summary>
public interface IScreenCapture
{
    IReadOnlyList<MonitorInfo> Monitors();
    ScreenFrame? Capture(int monitorIndex, int maxWidth, int quality);
    /// <summary>Quadro BGRA reduzido para o codificador de vídeo (null quando a tela não está disponível).</summary>
    RawFrame? CaptureRaw(int monitorIndex, int maxWidth);
    /// <summary>
    /// Último quadro do monitor já convertido para o codificador, no buffer informado (maxWidth 0 = resolução nativa; nunca amplia).
    /// Falso quando a tela não está disponível; <paramref name="changed"/> é falso quando nada mudou desde o quadro anterior.
    /// </summary>
    bool CaptureInto(int monitorIndex, int maxWidth, VideoFrame target, out bool changed);
    /// <summary>Motivo da última tentativa que não produziu imagem por falha do mecanismo; nulo quando está funcionando.</summary>
    string? Failure => null;
    /// <summary>Libera sessões de captura mantidas abertas (chamado quando não há visualizador nem captura agendada).</summary>
    void Release();
    /// <summary>Mecanismo que produziu o último quadro (wgc, dxgi ou gdi), para o diagnóstico e as estatísticas.</summary>
    string Backend { get; }
    /// <summary>Mecanismo pedido pela política da empresa (auto, wgc, dxgi ou gdi).</summary>
    void Prefer(string mechanism) { }
    /// <summary>Se o Windows desenha a borda de captura com o mecanismo em uso; null quando não se sabe.</summary>
    bool? SystemBorder => null;
    /// <summary>Pedido, mecanismo em uso e motivo de uma eventual reserva no monitor informado.</summary>
    CaptureState State(int monitorIndex) => new(CaptureMechanisms.Auto, Backend, null, SystemBorder);
}

/// <summary>Como a transmissão é indicada no computador. Em todos os modos o aplicativo e a bandeja mostram a sessão ativa.</summary>
public enum NoticeMode { Full, Discreet, Off }

/// <summary>Indicação de transmissão no computador, conforme o modo definido pela empresa.</summary>
public interface ISharingIndicator
{
    void Show(string viewer, string notice, NoticeMode mode = NoticeMode.Full, bool remoteControl = false);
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
    /// <param name="codecs">Codecs que este computador sabe produzir, na ordem de preferência; o primeiro aceito pela oferta é usado.</param>
    Task<string> AnswerAsync(string offerSdp, IReadOnlyList<IceServer> servers, bool relayOnly, IReadOnlyList<string> codecs, CancellationToken ct);
    void AddRemoteCandidate(string candidate, string? sdpMid, int? sdpMLineIndex);
    void SendBinary(ReadOnlyMemory<byte> data);
    void SendText(string text);
    long BufferedBytes { get; }
    /// <summary>Codec de vídeo negociado (h264 ou vp8) ou null quando o visualizador só aceita o canal de dados (JPEG).</summary>
    string? VideoCodec { get; }
    /// <summary>Envia um quadro já codificado pela trilha de vídeo; devolve os bytes enviados (0 se nada foi enviado).</summary>
    int SendSample(ReadOnlyMemory<byte> sample, TimeSpan duration);
    PeerStats Stats();
}

public interface IRtcPeerFactory
{
    IRtcPeer Create();
}

/// <summary>Estado da transmissão exibido no status do agente e no diagnóstico.</summary>
public sealed record LiveStatus(bool Active, string? Viewer, string? Path, double RttMs, int Fps, int Kbps, int Width, string? Note, string? Encoder = null, string? Mode = null);

public static class JsonExt
{
    public static string? Str(this JsonNode? node, string key) => node?[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    public static int? Int(this JsonNode? node, string key) => node?[key] is JsonValue v && v.TryGetValue<int>(out var i) ? i : null;
}
