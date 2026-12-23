using System.Security.Cryptography;
using UnionWorld.Agent.Core;

namespace UnionWorld.Agent.Windows;

/// <summary>Credenciais do computador protegidas pelo DPAPI do usuário do Windows (sem LOCAL_MACHINE).</summary>
public sealed class DpapiSecretStore(string path) : ISecretStore
{
    static readonly byte[] Entropy = "UnionWorld.Windows.Device.v1"u8.ToArray();

    public byte[]? Load()
    {
        if (!File.Exists(path)) return null;
        var bytes = File.ReadAllBytes(path);
        if (bytes.Length > 65536) throw new InvalidDataException("Credenciais inválidas.");
        return ProtectedData.Unprotect(bytes, Entropy, DataProtectionScope.CurrentUser);
    }

    public void Save(byte[] secret)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var encrypted = ProtectedData.Protect(secret, Entropy, DataProtectionScope.CurrentUser);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try { File.WriteAllBytes(temp, encrypted); File.Move(temp, path, true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    public void Delete() { if (File.Exists(path)) File.Delete(path); }
}
