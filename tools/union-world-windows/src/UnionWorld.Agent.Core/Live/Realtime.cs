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
    event Action<string, JsonObject>? Broadcast;
    Task SendAsync(string eventName, JsonObject payload, CancellationToken ct);
}

public interface IRealtimeConnection
{
    Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct);
    bool Connected { get; }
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
    IRealtimeSocket? socket;
    Task? loop;
    long counter;

    public bool Connected { get; private set; }
    public event Action<bool>? ConnectionChanged;

    public RealtimeClient(string projectUrl, string apiKey, Func<CancellationToken, Task<string>> token, Func<IRealtimeSocket>? socketFactory = null, Action<string>? log = null)
    {
        var host = new Uri(projectUrl).Host;
        baseUri = new Uri($"wss://{host}/realtime/v1/websocket?apikey={Uri.EscapeDataString(apiKey)}&vsn=1.0.0");
        this.token = token; this.socketFactory = socketFactory ?? (() => new WebSocketRealtimeSocket()); this.log = log ?? (_ => { });
    }

    string NextRef() => Interlocked.Increment(ref counter).ToString();

    public void Start() => loop ??= Task.Run(() => RunAsync(stop.Token));

    async Task RunAsync(CancellationToken ct)
    {
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                socket = socketFactory();
                await socket.ConnectAsync(baseUri, ct).ConfigureAwait(false);
                SetConnected(true); failures = 0;
                foreach (var channel in channels.Values) await channel.RejoinAsync(ct).ConfigureAwait(false);
                using var pump = CancellationTokenSource.CreateLinkedTokenSource(ct);
                var heartbeat = HeartbeatAsync(pump.Token);
                try
                {
                    for (;;)
                    {
                        var text = await socket.ReceiveAsync(ct).ConfigureAwait(false);
                        if (text is null) break;
                        Dispatch(text);
                    }
                }
                finally { pump.Cancel(); try { await heartbeat.ConfigureAwait(false); } catch (OperationCanceledException) { } }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception e) { log("realtime: " + e.GetType().Name + " " + e.Message); }
            SetConnected(false);
            if (socket is not null) { try { await socket.DisposeAsync().ConfigureAwait(false); } catch { } socket = null; }
            failures++;
            var delay = TimeSpan.FromSeconds(Math.Min(120, 2 * Math.Pow(2, Math.Min(failures, 6)))) + TimeSpan.FromMilliseconds(Random.Shared.Next(0, 1500));
            try { await Task.Delay(delay, ct).ConfigureAwait(false); } catch (OperationCanceledException) { break; }
        }
    }

    async Task HeartbeatAsync(CancellationToken ct)
    {
        var refreshAt = DateTimeOffset.UtcNow.AddMinutes(45);
        while (!ct.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromSeconds(25), ct).ConfigureAwait(false);
            await SendRawAsync(Phoenix.Heartbeat(NextRef()), ct).ConfigureAwait(false);
            if (DateTimeOffset.UtcNow >= refreshAt)
            {
                refreshAt = DateTimeOffset.UtcNow.AddMinutes(45);
                var fresh = await token(ct).ConfigureAwait(false);
                foreach (var channel in channels.Values) await channel.RefreshTokenAsync(fresh, ct).ConfigureAwait(false);
            }
        }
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
        if (message is null || !message.Topic.StartsWith("realtime:", StringComparison.Ordinal)) return;
        if (channels.TryGetValue(message.Topic["realtime:".Length..], out var channel)) channel.Handle(message);
    }

    public async Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct)
    {
        Start();
        var channel = channels.GetOrAdd(topic, t => new Channel(this, t, NextRef));
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        while (!Connected) await Task.Delay(100, timeout.Token).ConfigureAwait(false);
        await channel.RejoinAsync(timeout.Token).ConfigureAwait(false);
        await channel.JoinedAsync(timeout.Token).ConfigureAwait(false);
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
        public string Topic => topic;
        public event Action<string, JsonObject>? Broadcast;

        public async Task RejoinAsync(CancellationToken ct)
        {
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
                    joined.TrySetResult(message.Payload["status"]?.GetValue<string>() == "ok");
                    break;
                case "broadcast":
                    if (message.Payload["event"]?.GetValue<string>() is { } name && message.Payload["payload"] is JsonObject body) Broadcast?.Invoke(name, body);
                    break;
                case "phx_error" or "phx_close":
                    joined.TrySetResult(false);
                    break;
            }
        }

        public Task SendAsync(string eventName, JsonObject payload, CancellationToken ct) =>
            owner.SendRawAsync(Phoenix.Send(topic, eventName, payload, joinRef, nextRef()), ct);

        public ValueTask DisposeAsync()
        {
            owner.Forget(topic);
            return ValueTask.CompletedTask;
        }
    }
}
