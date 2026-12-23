using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core;

public sealed record SyncPolicy(bool MonitoringEnabled, bool PresenceEnabled, bool ForegroundAppEnabled, bool InventoryEnabled, int HeartbeatSeconds, int IdleThresholdSeconds)
{
    public static SyncPolicy Off { get; } = new(false, false, false, false, 60, 300);
}

public sealed record SyncResult(string Status, string? Name, SyncPolicy Policy, bool PrintAgent, bool MonitoringAgent);

public sealed class DeviceAuthException(string message) : Exception(message);

public interface IDeviceApi
{
    Task<SyncResult> SyncAsync(JsonObject payload, CancellationToken ct);
}

/// <summary>Cliente do Supabase com a identidade do computador: login por senha, renovação automática e uma RPC por ciclo.</summary>
public sealed class SupabaseDeviceApi(HttpClient http, DeviceCredentials credentials, IClock clock) : IDeviceApi
{
    string? accessToken;
    string? refreshToken;
    DateTimeOffset expiresAt;

    async Task EnsureTokenAsync(CancellationToken ct)
    {
        if (accessToken is not null && clock.Now < expiresAt - TimeSpan.FromMinutes(2)) return;
        var refresh = refreshToken is not null;
        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"{credentials.Url.TrimEnd('/')}/auth/v1/token?grant_type={(refresh ? "refresh_token" : "password")}")
        {
            Content = JsonContent.Create(refresh ? new { refresh_token = refreshToken } : (object)new { email = credentials.Email, password = credentials.Password }),
        };
        request.Headers.Add("apikey", credentials.PublicKey);
        using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            accessToken = null; refreshToken = null;
            if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                throw new DeviceAuthException("As credenciais deste computador foram rejeitadas.");
            throw new HttpRequestException($"Autenticação indisponível (HTTP {(int)response.StatusCode}).");
        }
        var body = await response.Content.ReadFromJsonAsync<JsonObject>(ct).ConfigureAwait(false) ?? throw new HttpRequestException("Resposta inválida.");
        accessToken = body["access_token"]?.GetValue<string>();
        refreshToken = body["refresh_token"]?.GetValue<string>();
        expiresAt = clock.Now.AddSeconds(body["expires_in"]?.GetValue<int>() ?? 3600);
        if (accessToken is null) throw new HttpRequestException("Resposta inválida.");
    }

    public async Task<SyncResult> SyncAsync(JsonObject payload, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            await EnsureTokenAsync(ct).ConfigureAwait(false);
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{credentials.Url.TrimEnd('/')}/rest/v1/rpc/workstation_device_sync_v1")
            {
                Content = JsonContent.Create(new JsonObject { ["p_payload"] = payload.DeepClone() }),
            };
            request.Headers.Add("apikey", credentials.PublicKey);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized && attempt == 0) { accessToken = null; continue; }
            if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized) throw new DeviceAuthException("Este computador não está autorizado.");
            if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Sincronização indisponível (HTTP {(int)response.StatusCode}).");
            var json = await response.Content.ReadFromJsonAsync<JsonObject>(ct).ConfigureAwait(false) ?? throw new HttpRequestException("Resposta inválida.");
            return Parse(json);
        }
    }

    public static SyncResult Parse(JsonObject json)
    {
        var status = json["status"]?.GetValue<string>() ?? "unknown";
        var policy = json["policy"] as JsonObject;
        var agents = json["agents"] as JsonObject;
        bool B(JsonObject? o, string k, bool d) => o?[k] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : d;
        int I(JsonObject? o, string k, int d) => o?[k] is JsonValue v && v.TryGetValue<int>(out var n) ? n : d;
        return new SyncResult(status, json["name"]?.GetValue<string>(),
            new SyncPolicy(B(policy, "monitoring_enabled", false), B(policy, "presence_enabled", false), B(policy, "foreground_app_enabled", false),
                B(policy, "inventory_enabled", false), Math.Clamp(I(policy, "heartbeat_seconds", 60), 30, 600), Math.Clamp(I(policy, "idle_threshold_seconds", 300), 60, 3600)),
            B(agents, "print", true), B(agents, "monitoring", true));
    }
}
