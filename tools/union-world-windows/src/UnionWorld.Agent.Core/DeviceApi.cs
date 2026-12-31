using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Core.Update;
using System.Text.Json.Nodes;

namespace UnionWorld.Agent.Core;

public sealed record SyncPolicy(bool MonitoringEnabled, bool PresenceEnabled, bool ForegroundAppEnabled, bool InventoryEnabled, int HeartbeatSeconds, int IdleThresholdSeconds)
{
    public static SyncPolicy Off { get; } = new(false, false, false, false, 60, 300);
}

/// <summary>Bloco "screen" do sincronismo: o que a empresa autorizou para transmissão e capturas, e a política de atualização.</summary>
public sealed record ScreenSync(
    bool LiveEnabled, IReadOnlyList<Guid> PendingSessions, LiveLimits Limits,
    bool CaptureEnabled, int CaptureIntervalSeconds, int CaptureMaxWidth, int CaptureQuality,
    string Notice, UpdatePolicy Update)
{
    public const string DefaultNotice = "Esta tela pode ser visualizada pela empresa conforme a política de monitoramento.";
    public static ScreenSync Off { get; } = new(false, Array.Empty<Guid>(), LiveLimits.Default, false, 300, 1280, 60, DefaultNotice, UpdatePolicy.Default);
}

public sealed record SyncResult(string Status, string? Name, SyncPolicy Policy, bool PrintAgent, bool MonitoringAgent, ScreenSync? Screen = null);

public sealed class DeviceAuthException(string message) : Exception(message);

public interface IDeviceApi
{
    Task<SyncResult> SyncAsync(JsonObject payload, CancellationToken ct);
}

/// <summary>Chamadas autenticadas com a identidade do computador (RPC, Edge Functions e envio de capturas).</summary>
public interface IDeviceGateway
{
    Task<string> AccessTokenAsync(CancellationToken ct);
    Task<JsonNode?> RpcAsync(string function, JsonObject args, CancellationToken ct);
    Task<JsonObject?> FunctionAsync(string name, JsonObject body, CancellationToken ct);
    /// <summary>Envia uma captura (JPEG) à função de capturas; devolve a resposta (ok/reason).</summary>
    Task<JsonObject?> UploadCaptureAsync(ReadOnlyMemory<byte> jpeg, JsonObject meta, CancellationToken ct);
}

/// <summary>Cliente do Supabase com a identidade do computador: login por senha, renovação automática e uma RPC por ciclo.</summary>
public sealed class SupabaseDeviceApi(HttpClient http, DeviceCredentials credentials, IClock clock) : IDeviceApi, IDeviceGateway
{
    string? accessToken;
    string? refreshToken;
    DateTimeOffset expiresAt;
    // Sincronismo, capturas, transmissão e Realtime pedem o token ao mesmo tempo: um login por vez.
    readonly SemaphoreSlim tokenLock = new(1, 1);

    async Task EnsureTokenAsync(CancellationToken ct)
    {
        if (accessToken is not null && clock.Now < expiresAt - TimeSpan.FromMinutes(2)) return;
        await tokenLock.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (accessToken is not null && clock.Now < expiresAt - TimeSpan.FromMinutes(2)) return;
            var hadRefresh = refreshToken is not null;
            try { await SignInAsync(ct).ConfigureAwait(false); }
            // Depois de uma indisponibilidade o token de renovação pode ter sido perdido: a senha do computador ainda vale.
            catch (DeviceAuthException) when (hadRefresh) { await SignInAsync(ct).ConfigureAwait(false); }
        }
        finally { tokenLock.Release(); }
    }

    async Task SignInAsync(CancellationToken ct)
    {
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

    /// <summary>Envia uma requisição autenticada; renova o token uma vez em caso de 401.</summary>
    async Task<HttpResponseMessage> SendAsync(Func<HttpRequestMessage> build, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            await EnsureTokenAsync(ct).ConfigureAwait(false);
            using var request = build();
            request.Headers.Add("apikey", credentials.PublicKey);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            var response = await http.SendAsync(request, ct).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized && attempt == 0) { response.Dispose(); accessToken = null; continue; }
            if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized)
            {
                response.Dispose();
                throw new DeviceAuthException("Este computador não está autorizado.");
            }
            return response;
        }
    }

    public async Task<string> AccessTokenAsync(CancellationToken ct)
    {
        await EnsureTokenAsync(ct).ConfigureAwait(false);
        return accessToken!;
    }

    public async Task<JsonNode?> RpcAsync(string function, JsonObject args, CancellationToken ct)
    {
        using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Post, $"{credentials.Url.TrimEnd('/')}/rest/v1/rpc/{function}")
        { Content = JsonContent.Create(args) }, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Chamada indisponível (HTTP {(int)response.StatusCode}).", null, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        return string.IsNullOrWhiteSpace(text) ? null : JsonNode.Parse(text);
    }

    public async Task<JsonObject?> FunctionAsync(string name, JsonObject body, CancellationToken ct)
    {
        using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Post, $"{credentials.Url.TrimEnd('/')}/functions/v1/{name}")
        { Content = JsonContent.Create(body) }, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Função indisponível (HTTP {(int)response.StatusCode}).", null, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonObject>(ct).ConfigureAwait(false);
    }

    public async Task<JsonObject?> UploadCaptureAsync(ReadOnlyMemory<byte> jpeg, JsonObject meta, CancellationToken ct)
    {
        using var response = await SendAsync(() =>
        {
            var request = new HttpRequestMessage(HttpMethod.Post, $"{credentials.Url.TrimEnd('/')}/functions/v1/workstation-capture")
            { Content = new ByteArrayContent(jpeg.ToArray()) };
            request.Content.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            request.Headers.Add("x-capture-meta", meta.ToJsonString());
            return request;
        }, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Envio indisponível (HTTP {(int)response.StatusCode}).", null, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonObject>(ct).ConfigureAwait(false);
    }

    public async Task<SyncResult> SyncAsync(JsonObject payload, CancellationToken ct)
    {
        using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Post, $"{credentials.Url.TrimEnd('/')}/rest/v1/rpc/workstation_device_sync_v1")
        { Content = JsonContent.Create(new JsonObject { ["p_payload"] = payload.DeepClone() }) }, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Sincronização indisponível (HTTP {(int)response.StatusCode}).");
        var json = await response.Content.ReadFromJsonAsync<JsonObject>(ct).ConfigureAwait(false) ?? throw new HttpRequestException("Resposta inválida.");
        return Parse(json);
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
            B(agents, "print", true), B(agents, "monitoring", true), ParseScreen(json["screen"] as JsonObject));
    }

    public static ScreenSync ParseScreen(JsonObject? screen)
    {
        if (screen is null) return ScreenSync.Off;
        var live = screen["live"] as JsonObject; var capture = screen["capture"] as JsonObject; var update = screen["update"] as JsonObject;
        bool B(JsonObject? o, string k, bool d) => o?[k] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : d;
        int I(JsonObject? o, string k, int d) => o?[k] is JsonValue v && v.TryGetValue<int>(out var n) ? n : d;
        var pending = new List<Guid>();
        if (live?["pending"] is JsonArray items)
            foreach (var item in items.Take(4))
                if (item is JsonValue v && v.TryGetValue<string>(out var text) && Guid.TryParse(text, out var id)) pending.Add(id);
        var limits = LiveLimitsParser.Parse(live, LiveLimits.Default);
        var notice = screen["notice"] is JsonValue n && n.TryGetValue<string>(out var text2) && !string.IsNullOrWhiteSpace(text2) ? text2 : ScreenSync.DefaultNotice;
        return new ScreenSync(B(live, "enabled", false), pending, limits, B(capture, "enabled", false),
            Math.Clamp(I(capture, "interval_seconds", 300), 60, 3600), Math.Clamp(I(capture, "max_width", 1280), 640, 1920),
            Math.Clamp(I(capture, "quality", 60), 30, 90), notice, UpdatePolicy.Parse(update));
    }
}
