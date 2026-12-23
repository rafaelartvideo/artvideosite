namespace UnionWorld.Agent.Core;

/// <summary>Projeto oficial do Union World. Somente chaves públicas e URLs: nenhum segredo vive neste aplicativo.</summary>
public static class OfficialProject
{
    public const string Url = "https://wmjmtcjpunmzvonlkjcu.supabase.co";
    public static string FunctionsUrl => Url + "/functions/v1";

    /// <summary>Chave publicável do projeto (pública por desenho; as regras de acesso ficam no banco). Usada só no login do usuário.</summary>
    public const string PublishableKey = "sb_publishable_L3xl0Kl3HZ3iXc_qTNrPmw_EU-9wTRp";

    /// <summary>
    /// Chave pública (ECDSA P-256, SPKI em Base64) que autentica o manifesto de atualização. A chave privada existe apenas como
    /// segredo do GitHub Actions; sem a assinatura válida nenhum instalador é executado.
    /// </summary>
    const string OfficialUpdatePublicKey = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEouLyvd3nYOaIcT//0wUND1q3DdN/FCRvwNDzJo4fSpwNtpS6tYaW3RImbc39+k8ZmDqb5ttn7cRzysi2HkbBYw==";

    /// <summary>Chave oficial, salvo na compilação de teste do CI (metadado de montagem), que usa uma chave descartável.</summary>
    public static readonly string UpdatePublicKey = typeof(OfficialProject).Assembly
        .GetCustomAttributes(typeof(System.Reflection.AssemblyMetadataAttribute), false).Cast<System.Reflection.AssemblyMetadataAttribute>()
        .FirstOrDefault(a => a.Key == "UnionWorld.UpdatePublicKey")?.Value ?? OfficialUpdatePublicKey;

    public const string UpdateManifestUrl = "https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/latest.json";

    /// <summary>Manifesto do canal: estável (latest.json, o que as instalações antigas também leem) ou pré-lançamento.</summary>
    public static string ManifestUrl(string channel) => channel == "prerelease"
        ? UpdateManifestUrl.Replace("latest.json", "latest-prerelease.json", StringComparison.Ordinal)
        : UpdateManifestUrl;

    /// <summary>Identificador estável desta instalação (não é segredo). Criado na primeira execução e mantido ao atualizar.</summary>
    public static Guid InstallId(AppPaths paths)
    {
        paths.Ensure();
        if (File.Exists(paths.InstallId) && Guid.TryParse(File.ReadAllText(paths.InstallId).Trim(), out var existing)) return existing;
        var created = Guid.NewGuid();
        File.WriteAllText(paths.InstallId, created.ToString("D"));
        return created;
    }
}
