namespace UnionWorld.Agent.Core;

/// <summary>Projeto oficial do Union World. Somente chaves públicas e URLs: nenhum segredo vive neste aplicativo.</summary>
public static class OfficialProject
{
    public const string Url = "https://wmjmtcjpunmzvonlkjcu.supabase.co";
    public static string FunctionsUrl => Url + "/functions/v1";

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
