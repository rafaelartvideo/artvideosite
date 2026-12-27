using System.Buffers.Binary;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

/// <summary>O que a sessão de suporte libera. Vem SEMPRE do servidor (permissão do operador, política, estação e consentimento), nunca do visualizador.</summary>
public sealed record SupportGrants(bool Input, bool Clipboard, bool FilesSend, bool FilesReceive)
{
    public static SupportGrants None { get; } = new(false, false, false, false);
    public bool Any => Input || Clipboard || FilesSend || FilesReceive;

    public static SupportGrants Parse(JsonNode? node)
    {
        bool B(string k) => node?[k] is JsonValue v && v.TryGetValue<bool>(out var b) && b;
        return node is JsonObject ? new SupportGrants(B("input"), B("clipboard"), B("files_send"), B("files_receive")) : None;
    }

    public JsonObject ToJson() => new() { ["input"] = Input, ["clipboard"] = Clipboard, ["files_send"] = FilesSend, ["files_receive"] = FilesReceive };
}

/// <summary>Um comando de mouse ou teclado enviado pelo operador. X e Y vão de 0 a 1 dentro do monitor exibido.</summary>
public sealed record RemoteInputEvent(string Kind, double X = 0, double Y = 0, int Button = 0, int DeltaX = 0, int DeltaY = 0, string Code = "", string Key = "", int Modifiers = 0)
{
    public const int Control = 1, Alt = 2, Shift = 4, Meta = 8;

    public static RemoteInputEvent? Parse(JsonObject node)
    {
        double D(string k, double min, double max) => node[k] is JsonValue v && v.TryGetValue<double>(out var d) ? Math.Clamp(d, min, max) : 0;
        string S(string k, int max) => node[k] is JsonValue v && v.TryGetValue<string>(out var s) && s.Length <= max ? s : "";
        var kind = S("k", 4);
        return kind switch
        {
            "mm" or "md" or "mu" => new RemoteInputEvent(kind, D("x", 0, 1), D("y", 0, 1), (int)D("b", 0, 2)),
            "wh" => new RemoteInputEvent(kind, D("x", 0, 1), D("y", 0, 1), DeltaX: (int)D("dx", -1200, 1200), DeltaY: (int)D("dy", -1200, 1200)),
            "kd" or "ku" when S("c", 32).Length > 0 || S("key", 32).Length > 0 => new RemoteInputEvent(kind, Code: S("c", 32), Key: S("key", 32), Modifiers: (int)D("m", 0, 15)),
            "rel" => new RemoteInputEvent(kind),
            _ => null,
        };
    }
}

/// <summary>Injeção de mouse e teclado no computador. Só é chamada por uma sessão de suporte consentida e com a liberação vigente.</summary>
public interface IRemoteInput
{
    void Apply(RemoteInputEvent input, MonitorInfo monitor);
    /// <summary>Solta todas as teclas e botões que ficaram pressionados (fim da sessão ou perda da liberação).</summary>
    void ReleaseAll();
}

/// <summary>Área de transferência: só é lida ou escrita por uma ação explícita do operador, nunca observada.</summary>
public interface ILocalClipboard
{
    string? GetText();
    void SetText(string text);
}

public sealed record LocalFile(string Name, Stream Content) : IDisposable { public void Dispose() => Content.Dispose(); }

/// <summary>Arquivos: recebidos vão para uma pasta fixa; enviados são escolhidos pela pessoa no computador. Não há navegação remota em disco.</summary>
public interface ILocalFiles
{
    /// <summary>Abre o arquivo de destino na pasta de recebidos (nome saneado, sem sobrescrever). Devolve também como apagar se der errado.</summary>
    (Stream Content, string SavedName, Action Discard) Create(string suggestedName);
    Task<LocalFile?> PickAsync(string viewer, CancellationToken ct);
    /// <summary>Aviso ao usuário de que um arquivo foi salvo.</summary>
    void Saved(string savedName);
}

/// <summary>Pergunta ao usuário do computador se aceita o suporte remoto. Sem resposta no prazo, vale a recusa.</summary>
public interface IConsentPrompt
{
    Task<bool> AskAsync(string viewer, SupportGrants requested, TimeSpan timeout, CancellationToken ct);
}

public sealed record SupportServices(IRemoteInput Input, ILocalClipboard Clipboard, ILocalFiles Files, IConsentPrompt Consent);

/// <summary>Blocos de arquivo no canal de dados: "UF" (2) | idDaTransferência u32 | dados.</summary>
public static class FileChunk
{
    public const int HeaderSize = 6;
    public const int Size = 12_000;

    public static byte[] Pack(uint id, ReadOnlySpan<byte> data)
    {
        var buffer = new byte[HeaderSize + data.Length];
        buffer[0] = 0x55; buffer[1] = 0x46;
        BinaryPrimitives.WriteUInt32BigEndian(buffer.AsSpan(2), id);
        data.CopyTo(buffer.AsSpan(HeaderSize));
        return buffer;
    }

    public static bool TryParse(ReadOnlyMemory<byte> message, out uint id, out ReadOnlyMemory<byte> payload)
    {
        id = 0; payload = default;
        var span = message.Span;
        if (span.Length <= HeaderSize || span[0] != 0x55 || span[1] != 0x46) return false;
        id = BinaryPrimitives.ReadUInt32BigEndian(span[2..]); payload = message[HeaderSize..];
        return true;
    }
}

/// <summary>
/// Estado do suporte de uma sessão: consentimento, liberações vigentes e transferências. Cada ação confere a liberação no momento em que é
/// executada. Liberações que o servidor não reconfirma em 20 s deixam de valer (sem rede não há como saber se foram revogadas).
/// </summary>
public sealed class SupportController : IDisposable
{
    public const long MaxFileBytes = 100L * 1024 * 1024;
    readonly SupportServices services;
    readonly Func<string, long, Task<bool>> audit;
    readonly Action<string> send;
    readonly Action<byte[]> sendBinary;
    readonly Func<long> buffered;
    readonly Func<MonitorInfo?> monitor;
    readonly Action<string> log;
    readonly object gate = new();
    readonly SemaphoreSlim sequence = new(1, 1);
    SupportGrants grants = SupportGrants.None;
    bool consented;
    DateTimeOffset confirmedAt;
    Incoming? incoming;
    bool picking;
    readonly CancellationTokenSource lifetime = new();
    Task queue = Task.CompletedTask;

    sealed record Incoming(uint Id, long Size, Stream Content, string Name, Action Discard) { public long Received; }

    public TimeSpan GrantLifetime { get; init; } = TimeSpan.FromSeconds(20);
    public Func<DateTimeOffset> Now { get; init; } = () => DateTimeOffset.UtcNow;

    public SupportController(SupportServices services, Func<string, long, Task<bool>> audit, Action<string> send, Action<byte[]> sendBinary, Func<long> buffered, Func<MonitorInfo?> monitor, Action<string>? log = null)
    {
        this.services = services; this.audit = audit; this.send = send; this.sendBinary = sendBinary; this.buffered = buffered; this.monitor = monitor; this.log = log ?? (_ => { });
    }

    public bool Consented { get { lock (gate) return consented; } }

    /// <summary>Liberações em vigor agora (nada sem consentimento ou sem confirmação recente do servidor).</summary>
    public SupportGrants Effective { get { lock (gate) return consented && Now() - confirmedAt <= GrantLifetime ? grants : SupportGrants.None; } }

    public void Grant(SupportGrants value) { lock (gate) { consented = true; grants = value; confirmedAt = Now(); } Trim(); }

    /// <summary>Liberações devolvidas pelo relatório periódico. Só têm efeito depois do consentimento.</summary>
    public bool Refresh(SupportGrants value)
    {
        bool changed;
        lock (gate) { if (!consented) return false; changed = grants != value; grants = value; confirmedAt = Now(); }
        if (changed) Trim();
        return changed;
    }

    /// <summary>Solta teclas/botões e cancela transferências cuja liberação deixou de valer.</summary>
    public void Trim()
    {
        var now = Effective;
        if (!now.Input) services.Input.ReleaseAll();
        if (!now.FilesSend) Abort("permission_lost");
    }

    public void Handle(ControlMessages.Viewer message)
    {
        switch (message.Type)
        {
            case "in" when message.Input is { } input:
                lock (gate)
                {
                    if (!Effective.Input) return;
                    if (input.Kind == "rel") { services.Input.ReleaseAll(); return; }
                    if (monitor() is { } m) services.Input.Apply(input, m);
                }
                break;
            case "clip": Enqueue(() => ClipboardAsync(message)); break;
            case "file": Enqueue(() => FileAsync(message)); break;
        }
    }

    public void HandleBinary(ReadOnlyMemory<byte> data)
    {
        if (!FileChunk.TryParse(data, out var id, out var payload)) return;
        var copy = payload.ToArray();
        Enqueue(() =>
        {
            if (incoming is not { } file || file.Id != id) return Task.CompletedTask;
            if (!Effective.FilesSend) { Abort("permission_lost"); return Task.CompletedTask; }
            if (file.Received + copy.Length > file.Size) { Abort("size_mismatch"); return Task.CompletedTask; }
            file.Content.Write(copy); file.Received += copy.Length;
            return Task.CompletedTask;
        });
    }

    /// <summary>Executa em ordem de chegada, fora da thread da conexão.</summary>
    void Enqueue(Func<Task> work)
    {
        lock (gate)
        {
            if (lifetime.IsCancellationRequested) return;
            queue = queue.ContinueWith(async _ =>
            {
                try { if (!lifetime.IsCancellationRequested) await work().ConfigureAwait(false); }
                catch (Exception e) when (e is not OutOfMemoryException) { log("suporte: " + e.GetType().Name + " " + e.Message); send(ControlMessages.Error("action_failed")); }
            }, TaskScheduler.Default).Unwrap();
        }
    }

    public Task IdleAsync() { lock (gate) return queue; }

    async Task ClipboardAsync(ControlMessages.Viewer m)
    {
        if (!Effective.Clipboard) { send(ControlMessages.Error("not_allowed")); return; }
        if (m.Op == "set" && m.Text is { } text)
        {
            if (!await audit("clipboard_sent", System.Text.Encoding.UTF8.GetByteCount(text)).ConfigureAwait(false) || !Effective.Clipboard) { send(ControlMessages.Error("not_allowed")); return; }
            services.Clipboard.SetText(text);
        }
        else if (m.Op == "get")
        {
            var value = services.Clipboard.GetText() ?? "";
            if (value.Length > ControlMessages.MaxClipboardChars) value = value[..ControlMessages.MaxClipboardChars];
            if (!await audit("clipboard_received", System.Text.Encoding.UTF8.GetByteCount(value)).ConfigureAwait(false) || !Effective.Clipboard) { send(ControlMessages.Error("not_allowed")); return; }
            send(ControlMessages.ClipboardText(value));
        }
    }

    async Task FileAsync(ControlMessages.Viewer m)
    {
        switch (m.Op)
        {
            case "offer":
                Abort("replaced");
                if (!Effective.FilesSend) { send(ControlMessages.File("error", m.TransferId, reason: "not_allowed")); return; }
                if (m.Size > MaxFileBytes) { send(ControlMessages.File("error", m.TransferId, reason: "too_large")); return; }
                if (!await audit("file_sent", m.Size).ConfigureAwait(false) || !Effective.FilesSend) { send(ControlMessages.File("error", m.TransferId, reason: "not_allowed")); return; }
                var (content, saved, discard) = services.Files.Create(m.Name!);
                incoming = new Incoming(m.TransferId, m.Size, content, saved, discard);
                send(ControlMessages.File("accept", m.TransferId, saved));
                break;
            case "end":
                if (incoming is not { } file || file.Id != m.TransferId) return;
                if (file.Received != file.Size) { Abort("size_mismatch"); return; }
                incoming = null;
                file.Content.Dispose();
                services.Files.Saved(file.Name);
                send(ControlMessages.File("done", file.Id, file.Name, file.Size));
                break;
            case "cancel": Abort("cancelled"); break;
            case "request":
                if (!Effective.FilesReceive) { send(ControlMessages.File("error", m.TransferId, reason: "not_allowed")); return; }
                if (picking) { send(ControlMessages.File("error", m.TransferId, reason: "busy")); return; }
                picking = true;
                // A escolha é da pessoa no computador e pode demorar: não segura a fila.
                _ = Task.Run(() => SendFileAsync(m.TransferId));
                break;
        }
    }

    async Task SendFileAsync(uint id)
    {
        try
        {
            using var file = await services.Files.PickAsync("", lifetime.Token).ConfigureAwait(false);
            if (file is null) { send(ControlMessages.File("error", id, reason: "declined")); return; }
            var size = file.Content.Length;
            if (size > MaxFileBytes) { send(ControlMessages.File("error", id, reason: "too_large")); return; }
            if (!Effective.FilesReceive || !await audit("file_received", size).ConfigureAwait(false)) { send(ControlMessages.File("error", id, reason: "not_allowed")); return; }
            send(ControlMessages.File("offer", id, file.Name, size));
            var buffer = new byte[FileChunk.Size];
            int read;
            while ((read = await file.Content.ReadAsync(buffer, lifetime.Token).ConfigureAwait(false)) > 0)
            {
                while (buffered() > 512 * 1024) await Task.Delay(20, lifetime.Token).ConfigureAwait(false);
                if (!Effective.FilesReceive) { send(ControlMessages.File("error", id, reason: "permission_lost")); return; }
                sendBinary(FileChunk.Pack(id, buffer.AsSpan(0, read)));
            }
            send(ControlMessages.File("end", id));
        }
        catch (OperationCanceledException) { }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log("suporte: envio de arquivo falhou: " + e.GetType().Name); send(ControlMessages.File("error", id, reason: "read_failed")); }
        finally { picking = false; }
    }

    void Abort(string reason)
    {
        if (Interlocked.Exchange(ref incoming, null) is not { } file) return;
        try { file.Content.Dispose(); file.Discard(); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log("suporte: não foi possível apagar o arquivo incompleto"); }
        send(ControlMessages.File("error", file.Id, reason: reason));
    }

    /// <summary>Fim da sessão: encerra imediatamente o canal de controle.</summary>
    public void Dispose()
    {
        lock (gate) { consented = false; grants = SupportGrants.None; lifetime.Cancel(); }
        services.Input.ReleaseAll();
        Abort("session_ended");
    }
}
