using System.Net.Http.Json;
using System.Text.Json;

namespace UnionWorld.Agent.Core;

public sealed class EnrollmentException(string message, int? statusCode = null) : Exception(message)
{
    public int? StatusCode { get; } = statusCode;
}

/// <summary>Troca o código de uso único gerado no CRM pela identidade do computador.</summary>
public sealed class EnrollmentClient(HttpClient http, string functionsBaseUrl, string trustedProjectUrl)
{
    public static string MessageFor(int status) => status switch
    {
        400 => "Código inválido. Confira o código copiado do CRM.",
        403 => "Código expirado, inválido ou já utilizado. Gere outro no CRM.",
        409 => "O CRM aceitou o código, mas não concluiu o vínculo. Tente novamente ou gere outro código.",
        429 => "Muitas tentativas. Tente novamente em instantes.",
        _ => $"Serviço de pareamento indisponível (HTTP {status}).",
    };

    public static bool IsValidCode(string? code) =>
        code is { Length: 64 } && code.All(c => Uri.IsHexDigit(c));

    public async Task<DeviceCredentials> EnrollAsync(string code, Guid installId, string computerName, string hostname, string os,
        string agentVersion, CancellationToken ct = default)
    {
        code = (code ?? "").Trim().ToLowerInvariant();
        if (!IsValidCode(code)) throw new EnrollmentException(MessageFor(400), 400);
        using var response = await http.PostAsJsonAsync($"{functionsBaseUrl.TrimEnd('/')}/workstation-enroll",
            new { code, installId = installId.ToString("D"), computerName, hostname, os, agentVersion }, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new EnrollmentException(MessageFor((int)response.StatusCode), (int)response.StatusCode);
        var credentials = await response.Content.ReadFromJsonAsync<DeviceCredentials>(new JsonSerializerOptions(JsonSerializerDefaults.Web), ct).ConfigureAwait(false)
            ?? throw new EnrollmentException("Resposta de pareamento inválida.");
        if (!credentials.IsTrusted(trustedProjectUrl)) throw new EnrollmentException("Projeto de pareamento inválido.");
        return credentials;
    }
}
