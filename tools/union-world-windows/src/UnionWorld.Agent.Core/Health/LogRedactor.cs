using System.Text.RegularExpressions;

namespace UnionWorld.Agent.Core.Health;

/// <summary>Remove do registro técnico o que identifica a pessoa ou dá acesso: e-mail, tokens, chaves, endereços e nome de usuário do Windows.</summary>
public static partial class LogRedactor
{
    [GeneratedRegex(@"eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){0,2}")] private static partial Regex Jwt();
    [GeneratedRegex(@"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")] private static partial Regex Email();
    [GeneratedRegex(@"sb_(publishable|secret)_[A-Za-z0-9_-]+")] private static partial Regex Key();
    [GeneratedRegex(@"[A-Za-z0-9_+=]{40,}")] private static partial Regex LongSecret();
    [GeneratedRegex(@"((password|senha|secret|token|refresh_token|access_token|authorization|credential|apikey)[""']?\s*[:=]\s*[""']?(bearer\s+)?)[^\s""',;&]+", RegexOptions.IgnoreCase)] private static partial Regex NamedSecret();
    [GeneratedRegex(@"([A-Za-z]:[\\/]+Users[\\/]+)[^\\/""']+", RegexOptions.IgnoreCase)] private static partial Regex UserFolder();
    [GeneratedRegex(@"\b(\d{1,3}\.){3}\d{1,3}\b")] private static partial Regex Ipv4();
    [GeneratedRegex(@"\b([0-9a-fA-F]{1,4}:){4,7}[0-9a-fA-F]{1,4}\b")] private static partial Regex Ipv6();
    [GeneratedRegex(@"\?[^\s""']+=[^\s""']*")] private static partial Regex Query();
    [GeneratedRegex(@"[\x00-\x1F\x7F]+")] private static partial Regex Control();

    public static string Clean(string? line, int max = 300, params string?[] names)
    {
        var text = Control().Replace(line ?? "", " ");
        text = Jwt().Replace(text, "[token]");
        text = NamedSecret().Replace(text, "$1[oculto]");
        text = Email().Replace(text, "[e-mail]");
        text = Key().Replace(text, "[chave]");
        text = UserFolder().Replace(text, "$1[usuario]");
        text = Query().Replace(text, "?[omitido]");
        text = LongSecret().Replace(text, "[token]");
        text = Ipv4().Replace(text, "[ip]");
        text = Ipv6().Replace(text, "[ip]");
        foreach (var name in names)
            if (name is { Length: >= 3 }) text = text.Replace(name, "[usuario]", StringComparison.OrdinalIgnoreCase);
        return text.Length <= max ? text : text[..max];
    }

    /// <summary>Últimas linhas de um arquivo de registro, já limpas. Arquivo ausente ou em uso devolve o que for possível.</summary>
    public static IReadOnlyList<string> Tail(string path, int lines, params string?[] names)
    {
        var last = new Queue<string>(lines);
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            while (reader.ReadLine() is { } line) { if (last.Count == lines) last.Dequeue(); last.Enqueue(line); }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        return last.Select(line => Clean(line, 300, names)).ToList();
    }
}
