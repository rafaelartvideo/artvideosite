using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

/// <summary>Canal de transmissão (broadcast) do Supabase Realtime. Usado só para sinalização e controle; nunca para vídeo.</summary>
public interface IRealtimeChannel : IAsyncDisposable
{
    string Topic { get; }
    /// <summary>A entrada no canal está confirmada pelo servidor.</summary>
    bool Joined => true;
    event Action<bool>? JoinedChanged { add { } remove { } }
    event Action<string, JsonObject>? Broadcast;
    Task SendAsync(string eventName, JsonObject payload, CancellationToken ct);
}

public interface IRealtimeConnection
{
    Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct);
    bool Connected { get; }
    /// <summary>Descarta a conexão atual e abre outra (os canais são reentrados).</summary>
    void Reconnect(string why) { }
}

public interface IRealtimeSocket : IAsyncDisposable
{
    Task ConnectAsync(Uri uri, CancellationToken ct);
    Task SendAsync(string text, CancellationToken ct);
    /// <summary>Próxima mensagem de texto; null quando a conexão fechou.</summary>
    Task<string?> ReceiveAsync(CancellationToken ct);
}

public sealed class WebSocketRealtimeSocket : IRealtimeSocket
{
    readonly ClientWebSocket socket = new();
    public Task ConnectAsync(Uri uri, CancellationToken ct) => socket.ConnectAsync(uri, ct);
    public Task SendAsync(string text, CancellationToken ct) =>
        socket.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, ct);

    public async Task<string?> ReceiveAsync(CancellationToken ct)
    {
        var buffer = new byte[16 * 1024];
        using var message = new MemoryStream();
        for (;;)
        {
            var result = await socket.ReceiveAsync(buffer, ct).ConfigureAwait(false);
            if (result.MessageType == WebSocketMessageType.Close) return null;
            message.Write(buffer, 0, result.Count);
            if (message.Length > 256 * 1024) return null;
            if (result.EndOfMessage) return Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length);
        }
    }

    public ValueTask DisposeAsync() { socket.Dispose(); return ValueTask.CompletedTask; }
}

public static class Phoenix
{
    public static string Join(string topic, string token, string joinRef) => new JsonObject
    {
        ["topic"] = "realtime:" + topic, ["event"] = "phx_join", ["ref"] = joinRef, ["join_ref"] = joinRef,
        ["payload"] = new JsonObject
        {
            ["config"] = new JsonObject
            {
                ["broadcast"] = new JsonObject { ["self"] = false, ["ack"] = false },
                ["presence"] = new JsonObject { ["key"] = "" },
                ["postgres_changes"] = new JsonArray(),
                ["private"] = true,
            },
            ["access_token"] = token,
        },
    }.ToJsonString();

    public static string Heartbeat(string reference) => new JsonObject { ["topic"] = "phoenix", ["event"] = "heartbeat", ["payload"] = new JsonObject(), ["ref"] = reference }.ToJsonString();

    public static string AccessToken(string topic, string token, string joinRef, string reference) => new JsonObject
    {
        ["topic"] = "realtime:" + topic, ["event"] = "access_token", ["payload"] = new JsonObject { ["access_token"] = token }, ["ref"] = reference, ["join_ref"] = joinRef,
    }.ToJsonString();

    public static string Send(string topic, string eventName, JsonObject payload, string joinRef, string reference) => new JsonObject
    {
        ["topic"] = "realtime:" + topic, ["event"] = "broadcast", ["ref"] = reference, ["join_ref"] = joinRef,
        ["payload"] = new JsonObject { ["type"] = "broadcast", ["event"] = eventName, ["payload"] = payload.DeepClone() },
    }.ToJsonString();

    public sealed record Incoming(string Topic, string Event, string? Ref, JsonObject Payload);

    public static Incoming? Parse(string text)
    {
        try
        {
            if (JsonNode.Parse(text) is not JsonObject root) return null;
            return new Incoming(root["topic"]?.GetValue<string>() ?? "", root["event"]?.GetValue<string>() ?? "",
                root["ref"]?.ToString(), root["payload"] as JsonObject ?? new JsonObject());
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return null; }
    }
}

/// <summary>
/// Cliente mínimo do protocolo Phoenix do Supabase Realtime, com reconexão em backoff exponencial, reentrada nos canais
/// e renovação do token. Uma única conexão atende todos os canais do computador.
/// </summary>
public sealed class RealtimeClient : IRealtimeConnection, IAsyncDisposable
{
    readonly Uri baseUri;
    readonly Func<CancellationToken, Task<string>> token;
    readonly Func<IRealtimeSocket> socketFactory;
    readonly Action<string> log;
    readonly ConcurrentDictionary<string, Channel> channels = new();
    readonly SemaphoreSlim sendLock = new(1, 1);
    readonly CancellationTokenSource stop = new();
    readonly CancellationToken stopping;
    IRealtimeSocket? socket;
    Task? loop;
    long counter;

    public bool Connected { get; private set; }
    public event Action<bool>? ConnectionChanged;
    /// <summary>Primeira espera antes de voltar a um canal que caiu; dobra a cada tentativa, até 60 s.</summary>
    public TimeSpan RejoinDelay { get; init; } = TimeSpan.FromSeconds(5);
    /// <summary>Sinal de vida. Sem resposta até o próximo envio, a conexão é considerada morta mesmo que pareça aberta.</summary>
    public TimeSpan HeartbeatInterval { get; init; } = TimeSpan.FromSeconds(25);
    /// <summary>Base da espera entre reconexões; dobra a cada falha, até 60 s.</summary>
    public TimeSpan ReconnectDelay { get; init; } = TimeSpan.FromSeconds(2);
    public TimeSpan ConnectTimeout { get; init; } = TimeSpan.FromSeconds(30);
    CancellationTokenSource? connection;
    volatile string? pendingHeartbeat;

    public RealtimeClient(string projectUrl, string apiKey, Func<CancellationToken, Task<string>> token, Func<IRealtimeSocket>? socketFactory = null, Action<string>? log = null)
    {
        var host = new Uri(projectUrl).Host;
        baseUri = new Uri($"wss://{host}/realtime/v1/websocket?apikey={Uri.EscapeDataString(apiKey)}&vsn=1.0.0");
        this.token = token; this.socketFactory = socketFactory ?? (() => new WebSocketRealtimeSocket()); this.log = log ?? (_ => { });
        stopping = stop.Token;
    }

    string NextRef() => Interlocked.Increment(ref counter).ToString();

    public void Start() => loop ??= Task.Run(() => RunAsync(stop.Token));

    async Task RunAsync(CancellationToken ct)
    {
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            // Cancelada para descartar só esta conexão (sinal de vida sem resposta ou pedido de reconexão).
            using var current = CancellationTokenSource.CreateLinkedTokenSource(ct);
            try
            {
                socket = socketFactory();
                using (var opening = CancellationTokenSource.CreateLinkedTokenSource(current.Token))
                {
                    opening.CancelAfter(ConnectTimeout);
                    await socket.ConnectAsync(baseUri, opening.Token).ConfigureAwait(false);
                }
                connection = current; pendingHeartbeat = null;
                SetConnected(true); failures = 0;
                foreach (var channel in channels.Values) { await channel.RejoinAsync(current.Token).ConfigureAwait(false); channel.Watch(); }
                var heartbeat = HeartbeatAsync(current);
                try
                {
                    for (;;)
                    {
                        var text = await socket.ReceiveAsync(current.Token).ConfigureAwait(false);
                        if (text is null) break;
                        Dispatch(text);
                    }
                }
                finally { current.Cancel(); try { await heartbeat.ConfigureAwait(false); } catch (OperationCanceledException) { } }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception e) { log("realtime: " + e.GetType().Name + " " + e.Message); }
            connection = null;
            SetConnected(false);
            foreach (var channel in channels.Values) channel.Disconnected();
            if (socket is not null) { try { await socket.DisposeAsync().ConfigureAwait(false); } catch { } socket = null; }
            failures++;
            var delay = TimeSpan.FromMilliseconds(Math.Min(60_000, ReconnectDelay.TotalMilliseconds * Math.Pow(2, Math.Min(failures, 6))))
                + TimeSpan.FromMilliseconds(Random.Shared.Next(0, (int)Math.Min(1500, ReconnectDelay.TotalMilliseconds)));
            try { await Task.Delay(delay, ct).ConfigureAwait(false); } catch (OperationCanceledException) { break; }
        }
    }

    async Task HeartbeatAsync(CancellationTokenSource current)
    {
        var ct = current.Token;
        var refreshAt = DateTimeOffset.UtcNow.AddMinutes(45);
        while (!ct.IsCancellationRequested)
        {
            await Task.Delay(HeartbeatInterval, ct).ConfigureAwait(false);
            if (pendingHeartbeat is not null)
            {
                log("realtime: servidor sem responder; reconectando");
                current.Cancel();
                return;
            }
            try
            {
                var reference = NextRef();
                pendingHeartbeat = reference;
                await SendRawAsync(Phoenix.Heartbeat(reference), ct).ConfigureAwait(false);
                if (DateTimeOffset.UtcNow >= refreshAt)
                {
                    var fresh = await token(ct).ConfigureAwait(false);
                    foreach (var channel in channels.Values) await channel.RefreshTokenAsync(fresh, ct).ConfigureAwait(false);
                    refreshAt = DateTimeOffset.UtcNow.AddMinutes(45);
                }
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception e)
            {
                // Falha passageira (autenticação fora do ar, envio recusado) não pode parar o sinal de vida.
                log("realtime: " + e.GetType().Name + " " + e.Message);
                refreshAt = DateTimeOffset.UtcNow.AddMinutes(1);
            }
        }
    }

    public void Reconnect(string why)
    {
        log("realtime: reconectando (" + why + ")");
        try { connection?.Cancel(); } catch (ObjectDisposedException) { }
    }

    void SetConnected(bool value)
    {
        if (Connected == value) return;
        Connected = value; ConnectionChanged?.Invoke(value);
    }

    internal async Task SendRawAsync(string text, CancellationToken ct)
    {
        var current = socket ?? throw new InvalidOperationException("Sem conexão com o Realtime.");
        await sendLock.WaitAsync(ct).ConfigureAwait(false);
        try { await current.SendAsync(text, ct).ConfigureAwait(false); } finally { sendLock.Release(); }
    }

    void Dispatch(string text)
    {
        var message = Phoenix.Parse(text);
        if (message is null) return;
        if (message.Topic == "phoenix") { if (message.Ref == pendingHeartbeat) pendingHeartbeat = null; return; }
        if (!message.Topic.StartsWith("realtime:", StringComparison.Ordinal)) return;
        pendingHeartbeat = null; // qualquer mensagem de canal também prova que a conexão está viva
        if (channels.TryGetValue(message.Topic["realtime:".Length..], out var channel)) channel.Handle(message);
    }

    public async Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct)
    {
        Start();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        while (!Connected) await Task.Delay(100, timeout.Token).ConfigureAwait(false);
        // Só registra o canal com a conexão de pé: antes disso a conexão também entraria nele, duas vezes a mesma entrada.
        var channel = channels.GetOrAdd(topic, t => new Channel(this, t, NextRef));
        try
        {
            await channel.RejoinAsync(timeout.Token).ConfigureAwait(false);
            await channel.JoinedAsync(timeout.Token).ConfigureAwait(false);
        }
        catch { await channel.DisposeAsync().ConfigureAwait(false); throw; }
        return channel;
    }

    internal Task<string> TokenAsync(CancellationToken ct) => token(ct);
    internal void Forget(string topic) => channels.TryRemove(topic, out _);

    public async ValueTask DisposeAsync()
    {
        stop.Cancel();
        if (loop is not null) { try { await loop.ConfigureAwait(false); } catch (OperationCanceledException) { } }
        if (socket is not null) await socket.DisposeAsync().ConfigureAwait(false);
        stop.Dispose();
    }

    sealed class Channel(RealtimeClient owner, string topic, Func<string> nextRef) : IRealtimeChannel
    {
        string joinRef = "0";
        TaskCompletionSource<bool> joined = new(TaskCreationOptions.RunContinuationsAsynchronously);
        volatile bool healthy, everJoined, disposed;
        int watching;
        public string Topic => topic;
        public event Action<string, JsonObject>? Broadcast;
        public event Action<bool>? JoinedChanged;
        public bool Joined => healthy;

        void SetHealthy(bool value)
        {
            if (healthy == value) return;
            healthy = value;
            JoinedChanged?.Invoke(value);
        }

        public void Disconnected() => SetHealthy(false);

        public async Task RejoinAsync(CancellationToken ct)
        {
            SetHealthy(false);
            joined = new(TaskCreationOptions.RunContinuationsAsynchronously);
            joinRef = nextRef();
            await owner.SendRawAsync(Phoenix.Join(topic, await owner.TokenAsync(ct).ConfigureAwait(false), joinRef), ct).ConfigureAwait(false);
        }

        public async Task JoinedAsync(CancellationToken ct)
        {
            using var registration = ct.Register(() => joined.TrySetCanceled(ct));
            if (!await joined.Task.ConfigureAwait(false)) throw new UnauthorizedAccessException("O Realtime recusou o canal " + topic + ".");
        }

        public Task RefreshTokenAsync(string fresh, CancellationToken ct) => owner.SendRawAsync(Phoenix.AccessToken(topic, fresh, joinRef, nextRef()), ct);

        public void Handle(Phoenix.Incoming message)
        {
            switch (message.Event)
            {
                case "phx_reply" when message.Ref == joinRef:
                    var ok = message.Payload["status"]?.GetValue<string>() == "ok";
                    if (ok) { everJoined = true; SetHealthy(true); }
                    joined.TrySetResult(ok);
                    if (!ok) Lost("entrada recusada");
                    break;
                case "broadcast":
                    if (message.Payload["event"]?.GetValue<string>() is { } name && message.Payload["payload"] is JsonObject body) Broadcast?.Invoke(name, body);
                    break;
                // O fechamento de uma entrada anterior (mesmo canal, outra referência) não derruba a atual.
                case "phx_error" or "phx_close" when message.Ref is null || message.Ref == joinRef:
                    joined.TrySetResult(false);
                    Lost(message.Event);
                    break;
            }
        }

        /// <summary>Um canal que já esteve no ar e caiu não volta sozinho no servidor: sem isto, os avisos deixam de chegar em silêncio.</summary>
        void Lost(string why)
        {
            SetHealthy(false);
            if (!everJoined || disposed) return;
            owner.log("realtime: canal " + topic + " caiu (" + why + "); reentrando");
            Watch();
        }

        /// <summary>Insiste na entrada até o servidor confirmar (também quando a reentrada não recebe resposta).</summary>
        public void Watch()
        {
            if (!everJoined || disposed || healthy || Interlocked.Exchange(ref watching, 1) == 1) return;
            _ = Task.Run(KeepJoinedAsync);
        }

        async Task KeepJoinedAsync()
        {
            var ct = owner.stopping;
            var delay = owner.RejoinDelay;
            try
            {
                while (!ct.IsCancellationRequested)
                {
                    await Task.Delay(delay, ct).ConfigureAwait(false);
                    if (disposed || healthy) break;
                    delay = TimeSpan.FromMilliseconds(Math.Min(60_000, delay.TotalMilliseconds * 2));
                    if (!owner.Connected) continue;
                    try { await RejoinAsync(ct).ConfigureAwait(false); }
                    catch (Exception e) when (e is not OperationCanceledException) { owner.log("realtime: reentrada em " + topic + " falhou: " + e.Message); }
                }
            }
            catch (OperationCanceledException) { }
            finally
            {
                Interlocked.Exchange(ref watching, 0);
                // Uma queda entre a última verificação e a liberação acima não pode ficar sem vigia.
                if (!ct.IsCancellationRequested) Watch();
            }
        }

        public Task SendAsync(string eventName, JsonObject payload, CancellationToken ct) =>
            owner.SendRawAsync(Phoenix.Send(topic, eventName, payload, joinRef, nextRef()), ct);

        public ValueTask DisposeAsync()
        {
            disposed = true;
            owner.Forget(topic);
            return ValueTask.CompletedTask;
        }
    }
}
