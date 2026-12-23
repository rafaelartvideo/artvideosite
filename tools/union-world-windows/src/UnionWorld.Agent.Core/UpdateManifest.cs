using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace UnionWorld.Agent.Core;

/// <summary>Manifesto de atualização do canal Windows (separado do canal Android). Nada além de versão, arquivo e SHA-256.</summary>
public sealed record UpdateManifest(
    [property: JsonPropertyName("version")] string Version,
    [property: JsonPropertyName("url")] string Url,
    [property: JsonPropertyName("sha256")] string Sha256,
    [property: JsonPropertyName("size")] long Size)
{
    public const string TrustedHost = "github.com";
    public const string TrustedPathPrefix = "/rafaelartvideo/artvideosite/releases/download/union-world-windows/";

    public static UpdateManifest? Parse(string json)
    {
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
        && string.Equals(uri.Host, TrustedHost, StringComparison.OrdinalIgnoreCase) && uri.AbsolutePath.StartsWith(TrustedPathPrefix, StringComparison.Ordinal);

    public bool IsNewerThan(string current) =>
        System.Version.TryParse(Version, out var next) && System.Version.TryParse(current, out var now) && next > now;

    /// <summary>Confere tamanho e SHA-256 do arquivo baixado antes de qualquer instalação.</summary>
    public bool Verify(string path)
    {
        var info = new FileInfo(path);
        if (!info.Exists || info.Length != Size) return false;
        using var stream = File.OpenRead(path);
        var actual = Convert.ToHexString(SHA256.HashData(stream));
        return string.Equals(actual, Sha256, StringComparison.OrdinalIgnoreCase);
    }
}
