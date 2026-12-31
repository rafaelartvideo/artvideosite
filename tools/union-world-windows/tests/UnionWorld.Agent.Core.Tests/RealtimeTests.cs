using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

/// <summary>Servidor Realtime de mentira: registra o que o cliente envia e responde às entradas nos canais.</summary>
sealed class FakeSocket : IRealtimeSocket
{
    readonly Channel<string?> incoming = Channel.CreateUnbounded<string?>();
    public ConcurrentQueue<(string Topic, string Ref)> Joins { get; } = new();
    /// <summary>Resposta a cada entrada, pela ordem (1 = primeira); null = o servidor não responde.</summary>
    public Func<int, string?> Reply { get; set; } = _ => "ok";
    public Task ConnectAsync(Uri uri, CancellationToken ct) => Task.CompletedTask;
    public Task SendAsync(string text, CancellationToken ct)
    {
        var message = JsonNode.Parse(text)!.AsObject();
        if (message["event"]!.GetValue<string>() == "phx_join")
        {
            var topic = message["topic"]!.GetValue<string>(); var reference = message["ref"]!.GetValue<string>();
            Joins.Enqueue((topic, reference));
            if (Reply(Joins.Count) is { } status) Push(topic, "phx_reply", reference, new JsonObject { ["status"] = status });
        }
        return Task.CompletedTask;
    }
    public void Push(string topic, string eventName, string? reference, JsonObject payload) =>
        incoming.Writer.TryWrite(new JsonObject { ["topic"] = topic, ["event"] = eventName, ["ref"] = reference, ["payload"] = payload }.ToJsonString());
    public async Task<string?> ReceiveAsync(CancellationToken ct) => await incoming.Reader.ReadAsync(ct);
    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}

public class RealtimeTests
{
    const string Topic = "wsdev:pc";
    const string Full = "realtime:" + Topic;

    static RealtimeClient Client(FakeSocket socket) =>
        new("https://example.supabase.co", "public", _ => Task.FromResult("token"), () => socket) { RejoinDelay = TimeSpan.FromMilliseconds(40) };

    static async Task Until(Func<bool> condition)
    {
        for (var i = 0; i < 250 && !condition(); i++) await Task.Delay(20);
        Assert.True(condition());
    }

    static void Wake(FakeSocket socket) => socket.Push(Full, "broadcast", null, new JsonObject { ["event"] = "live_request", ["payload"] = new JsonObject { ["session"] = "1" } });

    [Theory]
    [InlineData("phx_close")]
    [InlineData("phx_error")]
    public async Task Canal_derrubado_pelo_servidor_e_reaberto_e_volta_a_receber_avisos(string eventName)
    {
        var socket = new FakeSocket();
        await using var client = Client(socket);
        var channel = await client.JoinAsync(Topic, default);
        var received = 0;
        channel.Broadcast += (_, _) => Interlocked.Increment(ref received);

        socket.Push(Full, eventName, socket.Joins.Last().Ref, new JsonObject());
        await Until(() => socket.Joins.Count == 2);
        Wake(socket);
        await Until(() => received == 1);
        await Task.Delay(300);
        Assert.Equal(2, socket.Joins.Count); // depois de confirmado, não insiste
    }

    [Fact]
    public async Task Reentrada_recusada_ou_sem_resposta_e_tentada_de_novo()
    {
        var socket = new FakeSocket { Reply = n => n switch { 2 => "error", 3 => null, _ => "ok" } };
        await using var client = Client(socket);
        await client.JoinAsync(Topic, default);
        socket.Push(Full, "phx_close", socket.Joins.Last().Ref, new JsonObject());
        await Until(() => socket.Joins.Count == 4);
        await Task.Delay(500);
        Assert.Equal(4, socket.Joins.Count);
    }

    [Fact]
    public async Task Fechamento_de_uma_entrada_antiga_nao_derruba_a_atual()
    {
        var socket = new FakeSocket();
        await using var client = Client(socket);
        await client.JoinAsync(Topic, default);
        socket.Push(Full, "phx_close", "referencia-antiga", new JsonObject());
        await Task.Delay(300);
        Assert.Single(socket.Joins);
    }

    [Fact]
    public async Task Entrada_recusada_logo_no_inicio_falha_para_quem_chamou_e_nao_fica_em_laco()
    {
        var socket = new FakeSocket { Reply = _ => "error" };
        await using var client = Client(socket);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => client.JoinAsync(Topic, default));
        await Task.Delay(300);
        Assert.Single(socket.Joins);
    }

    [Fact]
    public async Task Canal_descartado_nao_e_reaberto()
    {
        var socket = new FakeSocket();
        await using var client = Client(socket);
        var channel = await client.JoinAsync(Topic, default);
        await channel.DisposeAsync();
        socket.Push(Full, "phx_close", socket.Joins.Last().Ref, new JsonObject());
        await Task.Delay(300);
        Assert.Single(socket.Joins);
    }
}
