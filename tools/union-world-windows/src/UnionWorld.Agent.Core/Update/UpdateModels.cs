using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Core.Update;

/// <summary>Modo de atualização. A ordem importa: quanto maior o valor, mais restritivo (o usuário só pode restringir o que a empresa definiu).</summary>
public enum UpdateMode { Automatic = 0, DownloadConfirm = 1, Manual = 2 }

public static class UpdateModes
{
    public static UpdateMode Parse(string? value) => value switch
    {
        "download_confirm" => UpdateMode.DownloadConfirm,
        "manual" => UpdateMode.Manual,
        _ => UpdateMode.Automatic,
    };

    public static string Wire(UpdateMode mode) => mode switch { UpdateMode.DownloadConfirm => "download_confirm", UpdateMode.Manual => "manual", _ => "automatic" };

    /// <summary>O modo efetivo é o mais restritivo entre o da empresa e a preferência local do usuário.</summary>
    public static UpdateMode Effective(UpdateMode company, UpdateMode? local) => local is { } l && l > company ? l : company;
}

/// <summary>Janela permitida para instalar, já avaliada pelo servidor (fuso da empresa). O agente nunca inicia a instalação fora dela.</summary>
public sealed record InstallWindow(bool Enabled, bool AllowedNow, DateTimeOffset? EndsAt)
{
    public static InstallWindow Open { get; } = new(false, true, null);

    public bool Permits(DateTimeOffset now) => !Enabled || (AllowedNow && (EndsAt is null || now < EndsAt.Value - TimeSpan.FromMinutes(2)));
}

/// <summary>Política de atualização recebida no sincronismo (definida pela empresa no CRM).</summary>
public sealed record UpdatePolicy(
    UpdateMode Mode, string Channel, string? PinnedVersion, IReadOnlySet<string> PausedVersions, int RolloutPercent,
    InstallWindow Window, bool InstallRequested, bool CheckRequested)
{
    public static UpdatePolicy Default { get; } = new(UpdateMode.Automatic, "stable", null, new HashSet<string>(), 100, InstallWindow.Open, false, false);

    public static UpdatePolicy Parse(JsonObject? update)
    {
        if (update is null) return Default;
        bool B(JsonNode? n, bool d) => n is JsonValue v && v.TryGetValue<bool>(out var b) ? b : d;
        // Compatibilidade com o servidor anterior: sem "mode", "auto": false significa atualização somente por pedido.
        var mode = update.Str("mode") is { } m ? UpdateModes.Parse(m) : B(update["auto"], true) ? UpdateMode.Automatic : UpdateMode.Manual;
        var channel = update.Str("channel") is "prerelease" ? "prerelease" : "stable";
        var pinned = update.Str("pinned_version") is { } p && Version.TryParse(p, out _) ? p : null;
        var paused = new HashSet<string>(StringComparer.Ordinal);
        if (update["paused_versions"] is JsonArray list)
            foreach (var item in list.Take(50)) if (item is JsonValue v && v.TryGetValue<string>(out var s) && Version.TryParse(s, out _)) paused.Add(s);
        var rollout = Math.Clamp(update.Int("rollout_percent") ?? 100, 0, 100);
        var window = InstallWindow.Open;
        if (update["window"] is JsonObject w)
        {
            DateTimeOffset? ends = w.Str("ends_at") is { } e && DateTimeOffset.TryParse(e, out var parsed) ? parsed : null;
            window = new InstallWindow(B(w["enabled"], false), B(w["allowed_now"], true), ends);
        }
        return new UpdatePolicy(mode, channel, pinned, paused, rollout, window, B(update["requested"], false), B(update["check_requested"], false));
    }
}

public enum UpdatePhase
{
    Idle, Checking, UpToDate, Available, Downloading, ReadyToInstall, WaitingConfirmation, WaitingWindow, WaitingBusy,
    Installing, Failed, Paused, Blocked, ElevationRequired,
}

/// <summary>Estado exibido no aplicativo e reportado ao CRM (somente números e textos curtos; nenhum caminho ou dado pessoal).</summary>
public sealed record UpdateState(
    UpdatePhase Phase, string Installed, string? Target, int Progress, long DownloadedBytes, long TotalBytes, string? Message,
    DateTimeOffset? CheckedAt, IReadOnlyList<string> Notes, UpdateMode Mode, string Channel)
{
    public static UpdateState Initial(string installed) =>
        new(UpdatePhase.Idle, installed, null, 0, 0, 0, null, null, Array.Empty<string>(), UpdateMode.Automatic, "stable");

    /// <summary>Código estável para o CRM.</summary>
    public string Wire => Phase switch
    {
        UpdatePhase.Idle or UpdatePhase.Checking => "idle",
        UpdatePhase.UpToDate => "up_to_date",
        UpdatePhase.Available => "available",
        UpdatePhase.Downloading => "downloading",
        UpdatePhase.ReadyToInstall => "ready",
        UpdatePhase.WaitingConfirmation => "waiting_confirmation",
        UpdatePhase.WaitingWindow => "waiting_window",
        UpdatePhase.WaitingBusy => "waiting_busy",
        UpdatePhase.Installing => "installing",
        UpdatePhase.Failed => "failed",
        UpdatePhase.Paused => "paused",
        UpdatePhase.Blocked => "blocked",
        UpdatePhase.ElevationRequired => "elevation_required",
        _ => "idle",
    };

    public JsonObject ToReport()
    {
        var report = new JsonObject { ["state"] = Wire, ["progress"] = Progress, ["mode"] = UpdateModes.Wire(Mode), ["channel"] = Channel };
        if (Target is not null) report["target"] = Target;
        if (Phase == UpdatePhase.Failed && Message is not null) report["error"] = Message.Length > 200 ? Message[..200] : Message;
        if (CheckedAt is { } at) report["checked_at"] = at.ToString("O");
        return report;
    }
}

public enum UpdateOutcome { None, NotNeeded, Blocked, Failed, Launching }

/// <summary>Contexto de cada ciclo: o que o aplicativo está fazendo agora (nunca interrompe transmissão nem trabalho em andamento).</summary>
public sealed record UpdateContext(string Installed, UpdatePolicy Policy, bool Busy, bool UiOpen, int IdleSeconds, UpdateMode? LocalMode);
