using System.Text.Json;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

/// <summary>Mensagens de controle (JSON em texto) trocadas pelo canal de dados, ao lado dos quadros e dos blocos de arquivo.</summary>
public static class ControlMessages
{
    public const int MaxText = 70_000;           // só a área de transferência pode chegar perto disso
    public const int MaxShort = 512;
    public const int MaxClipboardChars = 60_000;

    public static string Hello(int monitors, int monitor, string viewerNotice, string encoder, string mode = "view", SupportGrants? grants = null, IReadOnlyList<MonitorInfo>? displays = null) =>
        new JsonObject
        {
            ["t"] = "hello", ["monitors"] = monitors, ["monitor"] = monitor, ["monitor_switch_ack"] = true, ["notice"] = viewerNotice, ["encoder"] = encoder, ["v"] = 2, ["mode"] = mode,
            ["grants"] = (grants ?? SupportGrants.None).ToJson(),
            ["displays"] = new JsonArray((displays ?? Array.Empty<MonitorInfo>()).Select(m => (JsonNode?)new JsonObject
            {
                ["i"] = m.Index, ["name"] = m.Name, ["w"] = m.Width, ["h"] = m.Height, ["primary"] = m.Primary, ["dpi"] = m.Dpi, ["hz"] = m.RefreshHz,
            }).ToArray()),
        }.ToJsonString();

    public static string Stats(double rttMs, double kbps, int fps, int width, string path, double cpuPct, CaptureState? capture = null) =>
        WithCapture(new JsonObject { ["t"] = "stats", ["rtt"] = Math.Round(rttMs), ["kbps"] = Math.Round(kbps), ["fps"] = fps, ["w"] = width, ["path"] = path, ["cpu"] = Math.Round(cpuPct, 1) }, capture).ToJsonString();

    /// <summary>Mecanismo pedido, o que realmente produziu a imagem, o motivo da reserva e se o Windows mostra a borda de captura.</summary>
    static JsonObject WithCapture(JsonObject message, CaptureState? capture)
    {
        if (capture is null) return message;
        message["capture_requested"] = capture.Requested;
        if (capture.Effective is not null) message["capture"] = capture.Effective;
        if (capture.Reason is not null) message["capture_note"] = Note(capture.Reason);
        if (capture.Border is not null) message["border"] = capture.Border;
        return message;
    }

    /// <summary>Motivo curto o bastante para o canal de dados e para o registro da sessão.</summary>
    public static string Note(string reason) => reason.Length <= 160 ? reason : reason[..160];

    public static string VideoStats(double rttMs, string path, double cpuPct, long ramMb, PumpMetrics m, int targetFps, int targetKbps, string codec, int level,
        CaptureState? capture = null) =>
        WithCapture(new JsonObject
        {
            ["t"] = "stats", ["rtt"] = Math.Round(rttMs), ["kbps"] = m.Kbps, ["fps"] = m.Fps, ["w"] = m.Width, ["h"] = m.Height, ["path"] = path, ["cpu"] = Math.Round(cpuPct, 1),
            ["ram"] = ramMb, ["target_fps"] = targetFps, ["target_kbps"] = targetKbps, ["codec"] = codec, ["encoder"] = m.Encoder, ["hw"] = m.Hardware,
            ["capture_ms"] = m.CaptureMs, ["encode_ms"] = m.EncodeMs, ["dropped"] = m.Dropped, ["level"] = level,
        }, capture).ToJsonString();

    public static string Bye(string reason) => new JsonObject { ["t"] = "bye", ["reason"] = reason }.ToJsonString();
    public static string Consent(string state) => new JsonObject { ["t"] = "consent", ["state"] = state }.ToJsonString();
    public static string Grants(SupportGrants grants) => new JsonObject { ["t"] = "grants", ["grants"] = grants.ToJson() }.ToJsonString();
    public static string ClipboardText(string text) => new JsonObject { ["t"] = "clip", ["op"] = "text", ["text"] = text }.ToJsonString();
    public static string Error(string code) => new JsonObject { ["t"] = "error", ["code"] = code }.ToJsonString();
    public static string File(string op, uint id, string? name = null, long? size = null, string? reason = null)
    {
        var o = new JsonObject { ["t"] = "file", ["op"] = op, ["id"] = id };
        if (name is not null) o["name"] = name; if (size is not null) o["size"] = size; if (reason is not null) o["reason"] = reason;
        return o.ToJsonString();
    }

    public sealed record Viewer(string Type, uint FrameId, string? Profile, int? Monitor, long? Timestamp, double Loss = 0, double JitterMs = 0, double RttMs = 0)
    {
        public RemoteInputEvent? Input { get; init; }
        public int Fps { get; init; }
        public int Width { get; init; }
        public string? Op { get; init; }
        public string? Text { get; init; }
        public uint TransferId { get; init; }
        public string? Name { get; init; }
        public long Size { get; init; }
    }

    public static LiveProfile ProfileOf(string? value) => value switch
    {
        "thumb" => LiveProfile.Thumb, "full" => LiveProfile.Full, "normal" => LiveProfile.Normal, "economy" => LiveProfile.Economy,
        "high" => LiveProfile.High, "max" => LiveProfile.Max, _ => LiveProfile.Auto,
    };

    static bool KnownProfile(string? p) => p is "thumb" or "normal" or "full" or "auto" or "economy" or "high" or "max";

    /// <summary>Interpreta uma mensagem do visualizador; qualquer coisa fora do formato é ignorada. Nenhuma mensagem executa comandos.</summary>
    public static Viewer? ParseViewer(string text)
    {
        if (text.Length > MaxText) return null;
        try
        {
            var node = JsonNode.Parse(text) as JsonObject;
            var type = node?["t"]?.GetValue<string>();
            if (text.Length > MaxShort && type != "clip") return null;
            switch (type)
            {
                case "ack": return new Viewer("ack", node!["id"]?.GetValue<uint>() ?? 0, null, null, null);
                case "profile":
                    var profile = node!["p"]?.GetValue<string>();
                    return KnownProfile(profile) ? new Viewer("profile", 0, profile, null, null) : null;
                case "tune":
                    var fps = (int)Number(node!, "fps", 0, 60); var width = (int)Number(node!, "w", 0, 7680); var quality = node!["q"]?.GetValue<string>();
                    if (quality is not null && !KnownProfile(quality)) return null;
                    return new Viewer("tune", 0, quality, null, null) { Fps = fps, Width = width };
                case "monitor":
                    var index = node!["i"]?.GetValue<int>();
                    return index is >= 0 and <= 7 ? new Viewer("monitor", 0, null, index, null) : null;
                case "rx":
                    return new Viewer("rx", 0, null, null, null,
                        Math.Clamp(node!["loss"]?.GetValue<double>() ?? 0, 0, 1), Math.Clamp(node["jitter"]?.GetValue<double>() ?? 0, 0, 10_000), Math.Clamp(node["rtt"]?.GetValue<double>() ?? 0, 0, 60_000));
                case "ping": return new Viewer("ping", 0, null, null, node!["ts"]?.GetValue<long>());
                case "bye": return new Viewer("bye", 0, null, null, null);
                case "in": return RemoteInputEvent.Parse(node!) is { } input ? new Viewer("in", 0, null, null, null) { Input = input } : null;
                case "clip":
                    var op = node!["op"]?.GetValue<string>();
                    if (op == "get") return new Viewer("clip", 0, null, null, null) { Op = op };
                    var value = node["text"]?.GetValue<string>();
                    return op == "set" && value is { Length: <= MaxClipboardChars } ? new Viewer("clip", 0, null, null, null) { Op = op, Text = value } : null;
                case "file":
                    var fileOp = node!["op"]?.GetValue<string>(); var id = node["id"]?.GetValue<uint>() ?? 0;
                    if (id == 0) return null;
                    if (fileOp == "offer")
                    {
                        var name = node["name"]?.GetValue<string>(); var size = node["size"]?.GetValue<long>() ?? -1;
                        return name is { Length: > 0 and <= 200 } && size >= 0 ? new Viewer("file", 0, null, null, null) { Op = fileOp, TransferId = id, Name = name, Size = size } : null;
                    }
                    return fileOp is "end" or "cancel" or "request" ? new Viewer("file", 0, null, null, null) { Op = fileOp, TransferId = id } : null;
                default: return null;
            }
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException or OverflowException) { return null; }
    }

    static double Number(JsonObject node, string key, double min, double max) => node[key] is JsonValue v && v.TryGetValue<double>(out var d) ? Math.Clamp(d, min, max) : min;
}
