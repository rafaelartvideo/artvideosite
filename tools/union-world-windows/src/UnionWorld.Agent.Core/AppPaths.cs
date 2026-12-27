namespace UnionWorld.Agent.Core;

/// <summary>Pastas por usuário do Windows. Nada é gravado fora de %LOCALAPPDATA%\UnionWorld\Windows (o programa fica em app\).</summary>
public sealed class AppPaths
{
    public string Root { get; }
    public AppPaths(string? root = null) =>
        Root = root ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UnionWorld", "Windows");
    public string Credentials => Path.Combine(Root, "device.dpapi");
    public string Queue => Path.Combine(Root, "queue.db");
    public string Status => Path.Combine(Root, "status.json");
    public string Log => Path.Combine(Root, "agent.log");
    public string Updates => Path.Combine(Root, "updates");
    public string Settings => Path.Combine(Root, "settings.json");
    public string InstallId => Path.Combine(Root, "install-id.txt");
    /// <summary>Programa instalado (substituído a cada atualização; nada do usuário fica aqui).</summary>
    public string AppDir => Path.Combine(Root, "app");
    /// <summary>Cópia da versão anterior, usada para voltar atrás se a atualização falhar.</summary>
    public string Rollback => Path.Combine(Root, "rollback");
    /// <summary>Cópia independente do executável usada para substituir os arquivos do programa (que estariam em uso).</summary>
    public string UpdaterDir => Path.Combine(Root, "updater");
    public string UpdaterExe => Path.Combine(UpdaterDir, "UnionWorld-Updater.exe");
    public string UpdateState => Path.Combine(Root, "update-state.json");
    public string UpdatePlan => Path.Combine(Root, "update-plan.json");
    public string UpdateJournal => Path.Combine(Root, "update-journal.json");
    public string UpdateResult => Path.Combine(Root, "update-result.json");
    public string UpdaterLog => Path.Combine(Root, "updater.log");
    public string InstallerLog => Path.Combine(Updates, "installer.log");
    public void Ensure() => Directory.CreateDirectory(Root);
}
