using System.Text.Json;
using System.Text.Json.Serialization;

namespace UnionWorld.Agent.Core;

/// <summary>Identidade própria do computador, devolvida uma única vez pelo pareamento. Nunca contém chave administrativa.</summary>
public sealed record DeviceCredentials(
    [property: JsonPropertyName("url")] string Url,
    [property: JsonPropertyName("publicKey")] string PublicKey,
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("password")] string Password,
    [property: JsonPropertyName("workstationId")] string WorkstationId,
    [property: JsonPropertyName("organizationId")] string OrganizationId)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public byte[] Serialize() => JsonSerializer.SerializeToUtf8Bytes(this, Json);
    public static DeviceCredentials? Deserialize(byte[] bytes) => JsonSerializer.Deserialize<DeviceCredentials>(bytes, Json);

    /// <summary>Somente o projeto oficial pode receber as credenciais: evita um servidor falso no pareamento.</summary>
    public bool IsTrusted(string expectedBaseUrl) =>
        Uri.TryCreate(Url, UriKind.Absolute, out var url) && Uri.TryCreate(expectedBaseUrl, UriKind.Absolute, out var expected)
        && url.Scheme == Uri.UriSchemeHttps && string.Equals(url.Host, expected.Host, StringComparison.OrdinalIgnoreCase)
        && Email.EndsWith("@devices.unionworld.com.br", StringComparison.Ordinal) && Password.Length >= 32 && PublicKey.Length > 20;
}

/// <summary>Armazenamento protegido de segredos (DPAPI no Windows; memória nos testes).</summary>
public interface ISecretStore
{
    byte[]? Load();
    void Save(byte[] secret);
    void Delete();
}

public sealed class MemorySecretStore : ISecretStore
{
    byte[]? value;
    public byte[]? Load() => value is null ? null : (byte[])value.Clone();
    public void Save(byte[] secret) => value = (byte[])secret.Clone();
    public void Delete() => value = null;
}
