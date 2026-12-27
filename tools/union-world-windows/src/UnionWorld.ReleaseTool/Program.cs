using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;

namespace UnionWorld.ReleaseTool;

/// <summary>
/// Ferramenta de publicação (usada pelo CI e nos testes locais). Gera e assina o manifesto de atualização com o MESMO código
/// que o aplicativo usa para verificá-lo (<see cref="UpdateManifest"/>), evitando divergência entre quem assina e quem confere.
/// A chave privada nunca é gravada em disco pelo CI: vem de variável de ambiente (segredo do GitHub Actions).
/// </summary>
static class Program
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true, DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull };

    static int Main(string[] args)
    {
        try
        {
            var command = args.FirstOrDefault();
            var options = Parse(args.Skip(1));
            return command switch
            {
                "gen-key" => GenKey(options),
                "sign" => Sign(options),
                "verify" => Verify(options),
                "history" => History(options),
                _ => Fail("uso: gen-key | sign | verify | history"),
            };
        }
        catch (Exception e) when (e is ArgumentException or IOException or CryptographicException or JsonException or FormatException)
        {
            return Fail(e.Message);
        }
    }

    static int Fail(string message) { Console.Error.WriteLine("erro: " + message); return 1; }

    static Dictionary<string, string> Parse(IEnumerable<string> args)
    {
        var map = new Dictionary<string, string>(); string? key = null;
        foreach (var arg in args)
        {
            if (arg.StartsWith("--")) { if (key is not null) map[key] = "true"; key = arg[2..]; }
            else if (key is not null) { map[key] = arg; key = null; }
        }
        if (key is not null) map[key] = "true";
        return map;
    }

    static string Need(Dictionary<string, string> o, string name) => o.TryGetValue(name, out var v) && v.Length > 0 ? v : throw new ArgumentException("falta --" + name);

    static int GenKey(Dictionary<string, string> o)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        File.WriteAllText(Need(o, "private"), key.ExportPkcs8PrivateKeyPem());
        File.WriteAllText(Need(o, "public"), Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()));
        return 0;
    }

    static ECDsa LoadPrivate(Dictionary<string, string> o)
    {
        var pem = o.TryGetValue("private-key-file", out var file) ? File.ReadAllText(file) : Environment.GetEnvironmentVariable(o.GetValueOrDefault("private-key-env", "UW_UPDATE_SIGNING_KEY")) ?? "";
        if (string.IsNullOrWhiteSpace(pem)) throw new ArgumentException("chave privada ausente");
        var key = ECDsa.Create(); key.ImportFromPem(pem);
        return key;
    }

    static int Sign(Dictionary<string, string> o)
    {
        var installer = Need(o, "installer");
        var info = new FileInfo(installer);
        var sha = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(installer))).ToLowerInvariant();
        var notes = o.TryGetValue("notes-file", out var nf) && File.Exists(nf)
            ? File.ReadAllLines(nf).Select(l => l.Trim().TrimStart('-', '*').Trim()).Where(l => l.Length > 0).Take(UpdateManifest.MaxNotes).Select(l => l.Length > UpdateManifest.MaxNoteChars ? l[..UpdateManifest.MaxNoteChars] : l).ToList()
            : new List<string>();
        var blocked = o.TryGetValue("blocked", out var b) ? b.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList() : null;
        var manifest = new UpdateManifest(Need(o, "version"), Need(o, "url"), sha, info.Length, null, 2, o.GetValueOrDefault("channel", "stable"), notes,
            o.GetValueOrDefault("published-at", DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")), o.GetValueOrDefault("min-version"), blocked,
            o.ContainsKey("require-authenticode"));
        if (!manifest.IsWellFormed()) throw new ArgumentException("manifesto inválido (versão, URL oficial, canal, notas)");
        using var key = LoadPrivate(o);
        string Sig(string text) => Convert.ToBase64String(key.SignData(Encoding.UTF8.GetBytes(text), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation));
        manifest = manifest with { Signature = Sig(manifest.CanonicalText()), SignatureV2 = Sig(manifest.CanonicalTextV2()) };
        // Conferência antes de publicar: o que sai daqui precisa ser aceito pelo aplicativo.
        var pub = Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
        if (!manifest.IsAuthentic(pub) || !manifest.IsAuthenticV1(pub)) throw new CryptographicException("a assinatura gerada não confere");
        File.WriteAllText(Need(o, "out"), JsonSerializer.Serialize(manifest, Json));
        return 0;
    }

    static int Verify(Dictionary<string, string> o)
    {
        var manifest = UpdateManifest.Parse(File.ReadAllText(Need(o, "manifest"))) ?? throw new ArgumentException("manifesto ilegível");
        var pub = o.TryGetValue("public-key", out var p) ? p : OfficialProject.UpdatePublicKey;
        if (!manifest.IsAuthentic(pub)) return Fail("assinatura v2 inválida");
        if (o.TryGetValue("installer", out var installer) && !manifest.Verify(installer)) return Fail("o instalador não confere com o manifesto");
        Console.WriteLine($"ok {manifest.Version} {manifest.Channel}");
        return 0;
    }

    /// <summary>Histórico de versões (releases.json): lista de manifestos, cada um com sua própria assinatura. Mais novo primeiro, no máximo 100.</summary>
    static int History(Dictionary<string, string> o)
    {
        var path = Need(o, "file");
        var entries = new List<JsonNode>();
        if (File.Exists(path) && JsonNode.Parse(File.ReadAllText(path)) is JsonObject existing && existing["releases"] is JsonArray list) entries.AddRange(list.Where(x => x is not null).Select(x => x!.DeepClone()));
        if (o.TryGetValue("add", out var add))
        {
            var manifest = UpdateManifest.Parse(File.ReadAllText(add)) ?? throw new ArgumentException("manifesto ilegível");
            var node = JsonNode.Parse(File.ReadAllText(add))!;
            entries.RemoveAll(e => e?["version"]?.GetValue<string>() == manifest.Version && e?["channel"]?.GetValue<string>() == manifest.Channel);
            entries.Insert(0, node);
        }
        var sorted = entries.OrderByDescending(e => Version.TryParse(e["version"]?.GetValue<string>(), out var v) ? v : new Version(0, 0)).Take(100).ToList();
        var root = new JsonObject { ["schema"] = 2, ["releases"] = new JsonArray(sorted.ToArray()) };
        File.WriteAllText(path, root.ToJsonString(Json));
        return 0;
    }
}
