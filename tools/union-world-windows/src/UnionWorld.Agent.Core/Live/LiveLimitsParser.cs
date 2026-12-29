using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core.Live;

/// <summary>
/// Lê os limites enviados pelo servidor. As chaves antigas (max_fps, max_width, quality, max_kbps) continuam valendo com um servidor anterior;
/// "v2" traz os valores completos (até 60 quadros, resolução nativa, codec, qualidade, aceleração, adaptação e modo de aviso).
/// </summary>
public static class LiveLimitsParser
{
    public static LiveLimits Parse(JsonObject? live, LiveLimits fallback)
    {
        if (live is null) return fallback;
        static int? I(JsonNode? o, string k) => o?[k] is JsonValue v && v.TryGetValue<int>(out var n) ? n : null;
        static bool? B(JsonNode? o, string k) => o?[k] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : null;
        static string? T(JsonNode? o, string k) => o?[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
        var next = live["v2"] as JsonObject;
        var width = I(next, "width") ?? I(live, "max_width") ?? fallback.MaxWidth;
        var limits = new LiveLimits(
            Math.Clamp(I(next, "fps") ?? I(live, "max_fps") ?? fallback.MaxFps, 1, 60),
            width <= 0 ? 0 : Math.Clamp(width, 320, 7680),
            Math.Clamp(I(live, "quality") ?? fallback.Quality, 25, 90),
            Math.Clamp(I(next, "kbps") ?? I(live, "max_kbps") ?? fallback.MaxKbps, 100, 50_000));
        if (next is null) return limits with { Codec = fallback.Codec, Preset = fallback.Preset, HardwareAcceleration = fallback.HardwareAcceleration, Adaptive = fallback.Adaptive, Notice = fallback.Notice, Capture = fallback.Capture };
        return limits with
        {
            Codec = T(next, "codec") is "h264" or "vp8" or "auto" ? T(next, "codec")! : "auto",
            Preset = T(next, "preset") is "economy" or "normal" or "high" or "max" ? T(next, "preset")! : "normal",
            HardwareAcceleration = B(next, "hw") ?? true,
            Adaptive = B(next, "adaptive") ?? true,
            Notice = LiveLimits.ParseNotice(T(next, "notice_mode")),
            Capture = CaptureMechanisms.Normalize(T(next, "capture")),
        };
    }
}
