using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace UnionWorld.Agent.Core;

public sealed record EnrollableOrganization(Guid Id, string Name);

/// <summary>
/// Vínculo pela conta do Union World: entra com e-mail e senha, escolhe a empresa e pede o código de vínculo ao próprio CRM
/// (mesma permissão exigida no CRM: workstations.manage). A sessão do usuário existe só na memória durante o vínculo e é
/// encerrada em seguida; o computador passa a usar apenas a identidade própria criada pelo código. Nenhuma senha é gravada.
/// Contas com verificação em duas etapas ou login corporativo (SSO) não entram por aqui: usam o código gerado no CRM.
/// </summary>
public sealed class AccountLinkClient(HttpClient http, string projectUrl, string publishableKey)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    string Base => projectUrl.TrimEnd('/');

    HttpRequestMessage Request(HttpMethod method, string path, string? token, object? body = null)
    {
        var request = new HttpRequestMessage(method, Base + path);
        request.Headers.TryAddWithoutValidation("apikey", publishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token ?? publishableKey);
        if (body is not null) request.Content = JsonContent.Create(body, options: Json);
        return request;
    }

    public async Task<string> SignInAsync(string email, string password, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(email) || string.IsNullOrEmpty(password)) throw new EnrollmentException("Informe o e-mail e a senha da sua conta.");
        using var response = await http.SendAsync(Request(HttpMethod.Post, "/auth/v1/token?grant_type=password", null, new { email = email.Trim(), password }), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw new EnrollmentException(response.StatusCode is System.Net.HttpStatusCode.BadRequest or System.Net.HttpStatusCode.Unauthorized
                ? "E-mail ou senha incorretos." : response.StatusCode == System.Net.HttpStatusCode.TooManyRequests ? "Muitas tentativas. Tente novamente em instantes." : $"Serviço de login indisponível (HTTP {(int)response.StatusCode}).", (int)response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var token = document.RootElement.TryGetProperty("access_token", out var value) ? value.GetString() : null;
        if (string.IsNullOrEmpty(token)) throw new EnrollmentException("Resposta de login inválida.");
        if (HasVerifiedFactor(document.RootElement))
        {
            await SignOutAsync(token, ct).ConfigureAwait(false);
            throw new EnrollmentException("Esta conta usa verificação em duas etapas. Gere o código de vínculo no CRM e use a opção “Tenho um código”.");
        }
        return token;
    }

    /// <summary>Verdadeiro se o usuário tem algum fator de duas etapas verificado (a resposta de login traz user.factors).</summary>
    public static bool HasVerifiedFactor(JsonElement root)
    {
        if (!root.TryGetProperty("user", out var user) || !user.TryGetProperty("factors", out var factors) || factors.ValueKind != JsonValueKind.Array) return false;
        foreach (var factor in factors.EnumerateArray())
            if (factor.TryGetProperty("status", out var status) && status.GetString() == "verified") return true;
        return false;
    }

    public async Task<IReadOnlyList<EnrollableOrganization>> OrganizationsAsync(string token, CancellationToken ct = default)
    {
        using var response = await http.SendAsync(Request(HttpMethod.Post, "/rest/v1/rpc/workstations_enrollable_orgs_v1", token, new { }), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new EnrollmentException($"Não foi possível listar as empresas (HTTP {(int)response.StatusCode}).", (int)response.StatusCode);
        var list = await response.Content.ReadFromJsonAsync<List<EnrollableOrganization>>(Json, ct).ConfigureAwait(false) ?? [];
        return list;
    }

    public async Task<string> CreateCodeAsync(string token, Guid organizationId, string computerName, CancellationToken ct = default)
    {
        using var response = await http.SendAsync(Request(HttpMethod.Post, "/rest/v1/rpc/workstations_create_code_v1", token,
            new { p_organization_id = organizationId, p_label = computerName }), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw new EnrollmentException(response.StatusCode == System.Net.HttpStatusCode.Forbidden || response.StatusCode == System.Net.HttpStatusCode.Unauthorized
                ? "Sua conta não tem permissão para vincular computadores nesta empresa." : $"Não foi possível gerar o código (HTTP {(int)response.StatusCode}).", (int)response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var code = document.RootElement.TryGetProperty("code", out var value) ? value.GetString() : null;
        if (!EnrollmentClient.IsValidCode(code)) throw new EnrollmentException("Resposta do CRM inválida.");
        return code!;
    }

    /// <summary>
    /// Desvinculação autorizada: a mesma função do CRM (workstation-revoke) revoga o computador com a permissão do usuário
    /// (workstations.manage) e desativa a identidade do dispositivo. Só depois disso o aplicativo apaga as credenciais locais.
    /// </summary>
    public async Task RevokeAsync(string token, string workstationId, CancellationToken ct = default)
    {
        if (!Guid.TryParse(workstationId, out var id)) throw new EnrollmentException("Identificação do computador inválida.");
        using var request = new HttpRequestMessage(HttpMethod.Post, Base + "/functions/v1/workstation-revoke")
        {
            Content = JsonContent.Create(new { workstationId = id.ToString(), reason = "Desvinculado pelo aplicativo do computador" }, options: Json),
        };
        request.Headers.TryAddWithoutValidation("apikey", publishableKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
        if (response.IsSuccessStatusCode) return;
        throw new EnrollmentException(response.StatusCode is System.Net.HttpStatusCode.Forbidden or System.Net.HttpStatusCode.Unauthorized
            ? "Sua conta não tem permissão para desvincular computadores desta empresa." : $"Não foi possível desvincular (HTTP {(int)response.StatusCode}). Tente novamente.", (int)response.StatusCode);
    }

    public async Task SignOutAsync(string token, CancellationToken ct = default)
    {
        try { using var _ = await http.SendAsync(Request(HttpMethod.Post, "/auth/v1/logout", token), ct).ConfigureAwait(false); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { /* a sessão expira sozinha; nada é gravado */ }
    }
}
