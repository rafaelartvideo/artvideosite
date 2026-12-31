using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Health;
using UnionWorld.Agent.Core.Live;
using Xunit;
using Xunit.Abstractions;

namespace UnionWorld.Agent.Windows.Tests;

/// <summary>
/// Indisponibilidade temporária do Supabase, de ponta a ponta: um servidor local com HTTP e WebSocket é derrubado e religado, e o agente
/// (sincronismo, canal de controle, impressão, saúde e histórico reais) precisa voltar sozinho, sem ser recriado.
/// </summary>
public class OutageRecoveryTests(ITestOutputHelper output)
{
    const string WorkstationId = "10000000-0000-4000-8000-000000000001";

    enum Mode
    {
        Up,
        /// <summary>Tudo responde erro 521 e as conexões caem.</summary>
        Down,
        /// <summary>HTTP responde erro e a conexão em tempo real continua "aberta", sem responder nada.</summary>
        Frozen,
        /// <summary>No ar, mas os avisos do banco não são entregues (replicação do Realtime parada).</summary>
        Deaf,
    }

    sealed class FakeSupabase : IDisposable
    {
        readonly HttpListener listener = new();
        readonly ConcurrentDictionary<WebSocket, SemaphoreSlim> sockets = new();
        readonly CancellationTokenSource stop = new();
        public volatile Mode Mode = Mode.Up;
        public string Url { get; }
        public ConcurrentQueue<JsonObject> HealthCalls { get; } = new();
        public ConcurrentQueue<DateTimeOffset> Syncs { get; } = new();
        public ConcurrentQueue<DateTimeOffset> PrintPolls { get; } = new();
        public int Joins;

        public FakeSupabase()
        {
            var probe = new TcpListener(IPAddress.Loopback, 0); probe.Start();
            var port = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop();
            Url = $"http://localhost:{port}";
            listener.Prefixes.Add(Url + "/"); listener.Start();
            _ = Task.Run(AcceptAsync);
        }

        public void Set(Mode mode)
        {
            Mode = mode;
            if (mode == Mode.Down) foreach (var socket in sockets.Keys) socket.Abort();
        }

        async Task AcceptAsync()
        {
            while (!stop.IsCancellationRequested)
            {
                HttpListenerContext context;
                try { context = await listener.GetContextAsync(); }
                catch (Exception) { return; }
                _ = Task.Run(() => HandleAsync(context));
            }
        }

        async Task HandleAsync(HttpListenerContext context)
        {
            try
            {
                var path = context.Request.Url!.AbsolutePath;
                if (context.Request.IsWebSocketRequest)
                {
                    if (Mode is Mode.Down or Mode.Frozen) { context.Response.StatusCode = 521; context.Response.Close(); return; }
                    await SocketAsync((await context.AcceptWebSocketAsync(null)).WebSocket);
                    return;
                }
                using var reader = new StreamReader(context.Request.InputStream);
                var body = await reader.ReadToEndAsync();
                if (Mode is Mode.Down or Mode.Frozen) { context.Response.StatusCode = 521; context.Response.Close(); return; }
                JsonNode reply = new JsonObject();
                if (path.EndsWith("/auth/v1/token")) reply = new JsonObject { ["access_token"] = "t", ["refresh_token"] = "r", ["expires_in"] = 3600 };
                else if (path.EndsWith("workstation_device_sync_v1"))
                {
                    Syncs.Enqueue(DateTimeOffset.UtcNow);
                    reply = JsonNode.Parse("""{"status":"active","name":"Teste","policy":{"monitoring_enabled":false,"heartbeat_seconds":30},"agents":{"print":true,"monitoring":true}}""")!;
                }
                else if (path.EndsWith("workstation_print_poll_v1"))
                {
                    PrintPolls.Enqueue(DateTimeOffset.UtcNow);
                    reply = new JsonObject { ["status"] = "ready", ["server_id"] = Guid.NewGuid().ToString() };
                }
                else if (path.EndsWith("workstation_device_health_v1"))
                {
                    var payload = (JsonObject)JsonNode.Parse(body)!["p_payload"]!.DeepClone();
                    HealthCalls.Enqueue(payload);
                    var nonce = payload["probe"]?.GetValue<string>();
                    if (nonce is not null && Mode == Mode.Up) await BroadcastAsync("probe", new JsonObject { ["nonce"] = nonce });
                    reply = new JsonObject { ["status"] = "active", ["probe_sent"] = nonce is not null, ["log_requested"] = false };
                }
                var bytes = Encoding.UTF8.GetBytes(reply.ToJsonString());
                context.Response.ContentType = "application/json";
                await context.Response.OutputStream.WriteAsync(bytes);
                context.Response.Close();
            }
            catch (Exception) { /* conexão derrubada de propósito */ }
        }

        async Task SocketAsync(WebSocket socket)
        {
            var sending = sockets[socket] = new SemaphoreSlim(1, 1);
            var buffer = new byte[32 * 1024];
            try
            {
                while (socket.State == WebSocketState.Open)
                {
                    var result = await socket.ReceiveAsync(buffer, stop.Token);
                    if (result.MessageType == WebSocketMessageType.Close) break;
                    if (Mode == Mode.Frozen) continue;
                    var message = (JsonObject)JsonNode.Parse(Encoding.UTF8.GetString(buffer, 0, result.Count))!;
                    var kind = message["event"]!.GetValue<string>();
                    if (kind is not ("phx_join" or "heartbeat")) continue;
                    if (kind == "phx_join") Interlocked.Increment(ref Joins);
                    await SendAsync(socket, sending, new JsonObject
                    {
                        ["topic"] = message["topic"]!.DeepClone(), ["event"] = "phx_reply", ["ref"] = message["ref"]!.DeepClone(),
                        ["payload"] = new JsonObject { ["status"] = "ok" },
                    });
                }
            }
            catch (Exception) { }
            finally { sockets.TryRemove(socket, out _); }
        }

        async Task SendAsync(WebSocket socket, SemaphoreSlim sending, JsonObject message)
        {
            await sending.WaitAsync();
            try { await socket.SendAsync(Encoding.UTF8.GetBytes(message.ToJsonString()), WebSocketMessageType.Text, true, stop.Token); }
            finally { sending.Release(); }
        }

        public async Task BroadcastAsync(string name, JsonObject payload)
        {
            foreach (var (socket, sending) in sockets)
                await SendAsync(socket, sending, new JsonObject
                {
                    ["topic"] = "realtime:wsdev:" + WorkstationId, ["event"] = "broadcast",
                    ["payload"] = new JsonObject { ["type"] = "broadcast", ["event"] = name, ["payload"] = payload.DeepClone() },
                });
        }

        public void Dispose() { stop.Cancel(); foreach (var socket in sockets.Keys) socket.Abort(); listener.Close(); }
    }

    /// <summary>O cliente monta sempre wss://; aqui o mesmo WebSocket real é apontado para o servidor local.</summary>
    sealed class LocalSocket(string url) : IRealtimeSocket
    {
        readonly WebSocketRealtimeSocket inner = new();
        public Task ConnectAsync(Uri uri, CancellationToken ct) => inner.ConnectAsync(new Uri(url.Replace("http://", "ws://") + uri.PathAndQuery), ct);
        public Task SendAsync(string text, CancellationToken ct) => inner.SendAsync(text, ct);
        public Task<string?> ReceiveAsync(CancellationToken ct) => inner.ReceiveAsync(ct);
        public ValueTask DisposeAsync() => inner.DisposeAsync();
    }

    /// <summary>Relógio acelerado: os intervalos de minutos do agente passam em segundos.</summary>
    sealed class FastClock : IClock
    {
        readonly Stopwatch watch = Stopwatch.StartNew();
        readonly DateTimeOffset start = DateTimeOffset.UtcNow;
        public DateTimeOffset Now => start + watch.Elapsed * 60;
    }

    sealed class Probe : IHostProbe
    {
        public string Hostname => "TESTE";
        public string OsDescription => "Windows";
        public string WindowsUser => "";
        public bool IsSessionLocked() => false;
        public int IdleSeconds() => 0;
        public string? ForegroundProcessName() => null;
        public IReadOnlyDictionary<string, object> Inventory() => new Dictionary<string, object>();
    }

    [Theory]
    [InlineData(false, true)]  // o Supabase responde erro e as conexões caem; computador com impressora
    [InlineData(true, false)]  // as conexões ficam abertas e mudas; computador sem impressora
    public async Task Indisponibilidade_temporaria_e_recuperada_sem_reiniciar_o_agente(bool frozen, bool hasPrinter)
    {
        using var server = new FakeSupabase();
        var folder = Directory.CreateTempSubdirectory("uw-outage").FullName;
        var log = new ConcurrentQueue<string>();
        void Log(string line) => log.Enqueue($"{DateTimeOffset.UtcNow:HH:mm:ss.fff} {line}");
        var clock = new FastClock();
        var credentials = new DeviceCredentials(server.Url, "chave-publica", "ws@devices.unionworld.com.br", new string('x', 40), WorkstationId, "org");
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        var store = new SqlitePendingStore(Path.Combine(folder, "queue.db"));
        var monitor = new HealthMonitor(clock, store, Log);
        var api = new SupabaseDeviceApi(http, credentials, clock);
        await using var realtime = new RealtimeClient(server.Url, "chave-publica", ct => api.AccessTokenAsync(ct), () => new LocalSocket(server.Url), Log)
        {
            HeartbeatInterval = TimeSpan.FromMilliseconds(300), ReconnectDelay = TimeSpan.FromMilliseconds(100),
            RejoinDelay = TimeSpan.FromMilliseconds(100), ConnectTimeout = TimeSpan.FromSeconds(3),
        };
        var control = new ControlChannel(realtime, WorkstationId, Log, monitor, clock) { RetryDelay = TimeSpan.FromMilliseconds(100) };
        var health = new HealthReporter(api, monitor, store, clock, control, null, Log);
        var runtime = new AgentRuntime(api, new Probe(), store, clock, "1.0.0", _ => { }, Log, health: health);
        var printer = new UnifiedPrintWorker(new SupabaseDeviceApi(http, credentials, clock), new AppPaths(folder), Log, monitor, port: 0)
        { RetryDelay = TimeSpan.FromMilliseconds(100), PollInterval = TimeSpan.FromMilliseconds(500), InstalledPrinters = () => hasPrinter ? ["Impressora de teste"] : [] };
        var wakes = new ConcurrentQueue<Guid>();
        var printWakes = 0;
        control.LiveRequested += wakes.Enqueue;
        control.PrintRequested += () => { Interlocked.Increment(ref printWakes); printer.Wake(); };
        realtime.ConnectionChanged += connected => { if (connected) { runtime.Nudge(); printer.Wake(); } };

        using var cts = new CancellationTokenSource();
        var tasks = new[]
        {
            control.RunAsync(cts.Token), printer.RunAsync(cts.Token),
            Task.Run(async () => { while (!cts.IsCancellationRequested) { await runtime.TickAsync(cts.Token); await Task.Delay(100, cts.Token); } }),
        };
        try
        {
            async Task Until(Func<bool> condition, string what, int seconds = 20)
            {
                var watch = Stopwatch.StartNew();
                while (!condition())
                {
                    if (watch.Elapsed > TimeSpan.FromSeconds(seconds)) Assert.Fail($"Não aconteceu: {what}\n{string.Join("\n", log.TakeLast(40))}");
                    await Task.Delay(50);
                }
                output.WriteLine($"{what}: {watch.ElapsedMilliseconds} ms");
            }
            string? State(string service) => monitor.Get(service)?.State;
            bool Healthy() => State(AgentServices.Server) == "ok" && State(AgentServices.Control) == "ok" && State(AgentServices.Print) is "ok" or "off";

            await Until(() => Healthy() && server.HealthCalls.Any(c => c["probe"] is not null), "agente saudável antes da queda");
            await server.BroadcastAsync("live_request", new JsonObject { ["session"] = Guid.NewGuid().ToString() });
            await Until(() => wakes.Count == 1, "aviso de transmissão entregue antes da queda");

            server.Set(frozen ? Mode.Frozen : Mode.Down);
            await Until(() => State(AgentServices.Server) == "down" && State(AgentServices.Control) == "down" && State(AgentServices.Print) == "down", "queda detectada em cada serviço", 30);
            await Task.Delay(TimeSpan.FromSeconds(4)); // vários ciclos de espera crescente
            var healthDuringOutage = server.HealthCalls.Count;

            server.Set(Mode.Up);
            var restored = DateTimeOffset.UtcNow;
            await Until(() => Healthy() && server.Syncs.Any(t => t > restored) && server.PrintPolls.Any(t => t > restored), "todos os serviços recuperados sozinhos", 30);
            await server.BroadcastAsync("live_request", new JsonObject { ["session"] = Guid.NewGuid().ToString() });
            await server.BroadcastAsync("print_wake", new JsonObject());
            await Until(() => wakes.Count == 2 && printWakes == 1, "avisos voltam a chegar pelo canal reaberto");

            // O histórico guardado durante a queda chega ao servidor, com o tempo de recuperação.
            List<JsonObject> Events() => server.HealthCalls.SelectMany(c => (c["events"] as JsonArray ?? new JsonArray()).Select(e => (JsonObject)e!)).ToList();
            await Until(() => new[] { "server", "control", "print" }.All(service =>
                Events().Any(e => e["service"]!.GetValue<string>() == service && e["type"]!.GetValue<string>() == "lost")
                && Events().Any(e => e["service"]!.GetValue<string>() == service && e["type"]!.GetValue<string>() == "restored" && e["seconds"]!.GetValue<int>() > 0)),
                "queda e recuperação registradas no servidor");
            Assert.True(server.HealthCalls.Count > healthDuringOutage);
            await Until(() => store.PeekConnectivity(50).Count == 0, "fila local esvaziada");
            Assert.All(tasks, task => Assert.False(task.IsCompleted));
        }
        finally
        {
            cts.Cancel();
            try { await Task.WhenAll(tasks).WaitAsync(TimeSpan.FromSeconds(10)); } catch (Exception) { }
            store.Dispose();
            foreach (var line in log.TakeLast(60)) output.WriteLine(line);
        }
    }

    [Fact]
    public async Task Canal_aberto_que_nao_entrega_avisos_e_detectado_e_volta()
    {
        using var server = new FakeSupabase();
        var clock = new FastClock();
        var folder = Directory.CreateTempSubdirectory("uw-deaf").FullName;
        var credentials = new DeviceCredentials(server.Url, "chave-publica", "ws@devices.unionworld.com.br", new string('x', 40), WorkstationId, "org");
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        using var store = new SqlitePendingStore(Path.Combine(folder, "queue.db"));
        var monitor = new HealthMonitor(clock, store);
        var api = new SupabaseDeviceApi(http, credentials, clock);
        await using var realtime = new RealtimeClient(server.Url, "chave-publica", ct => api.AccessTokenAsync(ct), () => new LocalSocket(server.Url))
        { HeartbeatInterval = TimeSpan.FromMilliseconds(300), ReconnectDelay = TimeSpan.FromMilliseconds(100), RejoinDelay = TimeSpan.FromMilliseconds(100) };
        var control = new ControlChannel(realtime, WorkstationId, null, monitor, clock) { ProbeRetry = TimeSpan.FromSeconds(30), ProbeInterval = TimeSpan.FromSeconds(60) };
        var health = new HealthReporter(api, monitor, store, clock, control);
        using var cts = new CancellationTokenSource();
        var tasks = new[]
        {
            control.RunAsync(cts.Token),
            Task.Run(async () => { while (!cts.IsCancellationRequested) { control.CheckProbe(); await health.TickAsync(cts.Token); await Task.Delay(100, cts.Token); } }),
        };
        try
        {
            async Task Until(Func<bool> condition, string what)
            {
                var watch = Stopwatch.StartNew();
                while (!condition()) { if (watch.Elapsed > TimeSpan.FromSeconds(30)) Assert.Fail("Não aconteceu: " + what); await Task.Delay(50); }
                output.WriteLine($"{what}: {watch.ElapsedMilliseconds} ms");
            }
            await Until(() => monitor.Get("control")?.State == "ok", "canal entrou");
            server.Set(Mode.Deaf);
            await Until(() => monitor.Get("control") is { State: "down", Reason: "probe_lost" }, "aviso não entregue detectado");
            var joins = server.Joins;
            await Until(() => server.Joins > joins, "conexão refeita");
            server.Set(Mode.Up);
            await Until(() => monitor.Get("control")?.State == "ok", "entrega confirmada de novo");
        }
        finally
        {
            cts.Cancel();
            try { await Task.WhenAll(tasks).WaitAsync(TimeSpan.FromSeconds(10)); } catch (Exception) { }
        }
    }
}
