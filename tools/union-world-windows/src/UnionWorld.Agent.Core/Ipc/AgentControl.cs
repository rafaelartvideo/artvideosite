using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Update;

namespace UnionWorld.Agent.Core.Ipc;

/// <summary>Comandos que o aplicativo (interface) pode dar ao agente em execução. Nada aqui altera política da empresa.</summary>
public interface IAgentControlHandler
{
    JsonObject Snapshot();
    void CheckUpdates();
    void ApproveUpdate();
    void EndLive() { }
}

/// <summary>
/// Canal local entre a interface e o agente: pipe nomeado restrito ao usuário atual (CurrentUserOnly), uma linha JSON por pedido.
/// Substitui a leitura periódica de arquivos: a interface pergunta só quando precisa e o agente fica ocioso o resto do tempo.
/// </summary>
public static class AgentPipe
{
    public static string Name => "UnionWorld.Agent." + Environment.UserName.ToLowerInvariant();
    public const int MaxLine = 4096;

    public static async Task ServeAsync(IAgentControlHandler handler, CancellationToken ct, Action<string>? log = null, string? name = null)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var server = new NamedPipeServerStream(name ?? Name, PipeDirection.InOut, 4,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await server.WaitForConnectionAsync(ct).ConfigureAwait(false);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(TimeSpan.FromSeconds(5));
                var line = await ReadLineAsync(server, timeout.Token).ConfigureAwait(false);
                var response = Handle(handler, line);
                var bytes = Encoding.UTF8.GetBytes(response.ToJsonString() + "\n");
                await server.WriteAsync(bytes, timeout.Token).ConfigureAwait(false);
                await server.FlushAsync(timeout.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e) when (e is IOException or OperationCanceledException or InvalidOperationException or UnauthorizedAccessException)
            {
                log?.Invoke("pipe: " + e.Message);
                try { await Task.Delay(500, ct).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
            }
        }
    }

    static async Task<string> ReadLineAsync(Stream stream, CancellationToken ct)
    {
        var buffer = new byte[MaxLine]; var length = 0;
        while (length < MaxLine)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(length, 1), ct).ConfigureAwait(false);
            if (read == 0 || buffer[length] == (byte)'\n') break;
            length++;
        }
        return Encoding.UTF8.GetString(buffer, 0, length);
    }

    public static JsonObject Handle(IAgentControlHandler handler, string line)
    {
        try
        {
            var command = (JsonNode.Parse(line) as JsonObject)?["cmd"]?.GetValue<string>();
            switch (command)
            {
                case "snapshot": return new JsonObject { ["ok"] = true, ["data"] = handler.Snapshot() };
                case "update_check": handler.CheckUpdates(); return new JsonObject { ["ok"] = true };
                case "update_approve": handler.ApproveUpdate(); return new JsonObject { ["ok"] = true };
                case "live_end": handler.EndLive(); return new JsonObject { ["ok"] = true };
                default: return new JsonObject { ["ok"] = false, ["error"] = "unknown_command" };
            }
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            return new JsonObject { ["ok"] = false, ["error"] = "bad_request" };
        }
    }

    /// <summary>Cliente (interface): devolve nulo se o agente não estiver rodando.</summary>
    public static async Task<JsonObject?> RequestAsync(string command, CancellationToken ct, string? name = null)
    {
        try
        {
            await using var client = new NamedPipeClientStream(".", name ?? Name, PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(TimeSpan.FromSeconds(2));
            await client.ConnectAsync(timeout.Token).ConfigureAwait(false);
            var bytes = Encoding.UTF8.GetBytes(new JsonObject { ["cmd"] = command }.ToJsonString() + "\n");
            await client.WriteAsync(bytes, timeout.Token).ConfigureAwait(false);
            await client.FlushAsync(timeout.Token).ConfigureAwait(false);
            return JsonNode.Parse(await ReadLineAsync(client, timeout.Token).ConfigureAwait(false)) as JsonObject;
        }
        catch (Exception e) when (e is IOException or OperationCanceledException or JsonException or UnauthorizedAccessException) { return null; }
    }
}
