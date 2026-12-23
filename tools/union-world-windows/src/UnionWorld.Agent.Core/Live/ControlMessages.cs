using System.Text.Json;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

/// <summary>Mensagens de controle (JSON em texto) trocadas pelo canal de dados, ao lado dos quadros.</summary>
public static class ControlMessages
{
    public static string Hello(int monitors, int monitor, string viewerNotice, string encoder) =>
        new JsonObject { ["t"] = "hello", ["monitors"] = monitors, ["monitor"] = monitor, ["notice"] = viewerNotice, ["encoder"] = encoder, ["v"] = 1 }.ToJsonString();

    public static string Stats(double rttMs, double kbps, int fps, int width, string path, double cpuPct) =>
        new JsonObject { ["t"] = "stats", ["rtt"] = Math.Round(rttMs), ["kbps"] = Math.Round(kbps), ["fps"] = fps, ["w"] = width, ["path"] = path, ["cpu"] = Math.Round(cpuPct, 1) }.ToJsonString();

    public static string Bye(string reason) => new JsonObject { ["t"] = "bye", ["reason"] = reason }.ToJsonString();

    public sealed record Viewer(string Type, uint FrameId, string? Profile, int? Monitor, long? Timestamp, double Loss = 0, double JitterMs = 0, double RttMs = 0);

    /// <summary>Interpreta uma mensagem do visualizador; qualquer coisa fora do formato é ignorada.</summary>
    public static Viewer? ParseViewer(string text)
    {
        if (text.Length > 512) return null;
        try
        {
            var node = JsonNode.Parse(text) as JsonObject;
            var type = node?["t"]?.GetValue<string>();
            switch (type)
            {
                case "ack": return new Viewer("ack", node!["id"]?.GetValue<uint>() ?? 0, null, null, null);
                case "profile":
                    var profile = node!["p"]?.GetValue<string>();
                    return profile is "thumb" or "normal" or "full" ? new Viewer("profile", 0, profile, null, null) : null;
                case "monitor":
                    var index = node!["i"]?.GetValue<int>();
                    return index is >= 0 and <= 7 ? new Viewer("monitor", 0, null, index, null) : null;
                case "rx":
                    return new Viewer("rx", 0, null, null, null,
                        Math.Clamp(node!["loss"]?.GetValue<double>() ?? 0, 0, 1), Math.Clamp(node["jitter"]?.GetValue<double>() ?? 0, 0, 10_000), Math.Clamp(node["rtt"]?.GetValue<double>() ?? 0, 0, 60_000));
                case "ping": return new Viewer("ping", 0, null, null, node!["ts"]?.GetValue<long>());
                case "bye": return new Viewer("bye", 0, null, null, null);
                default: return null;
            }
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException) { return null; }
    }
}
