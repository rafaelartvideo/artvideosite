using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace UnionWorld.Agent.Core;

/// <summary>
/// Manifesto de atualização do canal Windows (separado do canal Android).
/// Esquema 1 (versões até 0.1.8): versão, URL, SHA-256, tamanho e <c>signature</c>. Continua publicado para que instalações antigas
/// consigam atualizar. Esquema 2: acrescenta canal, notas, data, versão mínima, versões bloqueadas e exigência de Authenticode,
/// todos cobertos por <c>signatureV2</c>. Este cliente só confia no esquema 2.
/// </summary>
public sealed record UpdateManifest(
    [property: JsonPropertyName("version")] string Version,
    [property: JsonPropertyName("url")] string Url,
    [property: JsonPropertyName("sha256")] string Sha256,
    [property: JsonPropertyName("size")] long Size,
    [property: JsonPropertyName("signature")] string? Signature = null,
    [property: JsonPropertyName("schema")] int Schema = 1,
    [property: JsonPropertyName("channel")] string Channel = "stable",
    [property: JsonPropertyName("notes")] IReadOnlyList<string>? Notes = null,
    [property: JsonPropertyName("publishedAt")] string? PublishedAt = null,
    [property: JsonPropertyName("minVersion")] string? MinVersion = null,
    [property: JsonPropertyName("blocked")] IReadOnlyList<string>? Blocked = null,
    [property: JsonPropertyName("requireAuthenticode")] bool RequireAuthenticode = false,
    [property: JsonPropertyName("signatureV2")] string? SignatureV2 = null)
{
    public const string TrustedHost = "github.com";
    public const string TrustedPathPrefix = "/rafaelartvideo/artvideosite/releases/download/union-world-windows/";
    public const int MaxManifestChars = 24_000;
    public const int MaxNotes = 20;
    public const int MaxNoteChars = 300;

    public static UpdateManifest? Parse(string json)
    {
        if (json.Length > MaxManifestChars) return null;
        try
        {
            var manifest = JsonSerializer.Deserialize<UpdateManifest>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            return manifest is not null && manifest.IsWellFormed() ? manifest : null;
        }
        catch (JsonException) { return null; }
    }

    public bool IsWellFormed() =>
        System.Version.TryParse(Version, out _) && Sha256.Length == 64 && Sha256.All(Uri.IsHexDigit) && Size is > 0 and < 500_000_000
        && Uri.TryCreate(Url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps
        && string.Equals(uri.Host, TrustedHost, StringComparison.OrdinalIgnoreCase) && uri.AbsolutePath.StartsWith(TrustedPathPrefix, StringComparison.Ordinal)
        && Channel is "stable" or "prerelease"
        && (Notes is null || (Notes.Count <= MaxNotes && Notes.All(n => n is { Length: <= MaxNoteChars })))
        && (MinVersion is null || System.Version.TryParse(MinVersion, out _))
        && (Blocked is null || (Blocked.Count <= 100 && Blocked.All(b => System.Version.TryParse(b, out _))))
        && (PublishedAt is null || DateTimeOffset.TryParse(PublishedAt, out _));

    /// <summary>Texto assinado do esquema 1: amarra versão, endereço, hash e tamanho.</summary>
    public string CanonicalText() => $"uw-windows-update/v1\n{Version}\n{Url}\n{Sha256.ToLowerInvariant()}\n{Size}";

    /// <summary>Texto assinado do esquema 2: tudo o que o aplicativo usa para decidir, inclusive as notas (por hash). Alterar qualquer campo invalida a assinatura.</summary>
    public string CanonicalTextV2()
    {
        var notesHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("\n", Notes ?? Array.Empty<string>())))).ToLowerInvariant();
        var blocked = string.Join(",", (Blocked ?? Array.Empty<string>()).OrderBy(x => x, StringComparer.Ordinal));
        return $"uw-windows-update/v2\n{Version}\n{Channel}\n{Url}\n{Sha256.ToLowerInvariant()}\n{Size}\n{PublishedAt ?? ""}\n{MinVersion ?? ""}\n{(RequireAuthenticode ? 1 : 0)}\n{blocked}\n{notesHash}";
    }

    /// <summary>
    /// Autenticidade: o SHA-256 sozinho não prova nada (quem troca o arquivo troca o hash). Só a assinatura ECDSA P-256 feita com a
    /// chave privada do projeto, conferida com a chave pública embarcada, autoriza a atualização.
    /// </summary>
    public bool IsAuthentic(string publicKeySpkiBase64) => VerifySignature(CanonicalTextV2(), SignatureV2, publicKeySpkiBase64);

    /// <summary>Esquema 1 (somente para testes de compatibilidade com instalações antigas).</summary>
    public bool IsAuthenticV1(string publicKeySpkiBase64) => VerifySignature(CanonicalText(), Signature, publicKeySpkiBase64);

    static bool VerifySignature(string text, string? signatureBase64, string publicKeySpkiBase64)
    {
        if (string.IsNullOrWhiteSpace(signatureBase64)) return false;
        try
        {
            var signature = Convert.FromBase64String(signatureBase64);
            if (signature.Length != 64) return false;
            using var key = ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKeySpkiBase64), out _);
            return key.VerifyData(Encoding.UTF8.GetBytes(text), signature, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        }
        catch (Exception e) when (e is FormatException or CryptographicException or ArgumentException) { return false; }
    }

    public bool IsNewerThan(string current) =>
        System.Version.TryParse(Version, out var next) && System.Version.TryParse(current, out var now) && next > now;

    /// <summary>A versão instalada precisa ser pelo menos a mínima declarada (saltos obrigatórios passam por uma versão intermediária).</summary>
    public bool CanUpgradeFrom(string current) =>
        MinVersion is null || (System.Version.TryParse(current, out var now) && System.Version.TryParse(MinVersion, out var min) && now >= min);

    [JsonIgnore]
    public bool IsBlocked => Blocked?.Contains(Version) == true;

    /// <summary>Confere tamanho e SHA-256 do arquivo baixado antes de qualquer instalação.</summary>
    public bool Verify(string path)
    {
        var info = new FileInfo(path);
        if (!info.Exists || info.Length != Size) return false;
        using var stream = File.OpenRead(path);
        var actual = Convert.ToHexString(SHA256.HashData(stream));
        return string.Equals(actual, Sha256, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Hosts aceitos depois dos redirecionamentos do GitHub (origem do pacote). Qualquer outro destino é recusado.</summary>
    public static bool IsTrustedDownloadHost(Uri? uri) =>
        uri is { Scheme: "https" } && (uri.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase)
            || uri.Host.EndsWith(".githubusercontent.com", StringComparison.OrdinalIgnoreCase));
}
