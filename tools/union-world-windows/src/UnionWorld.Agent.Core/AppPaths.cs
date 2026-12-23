namespace UnionWorld.Agent.Core;

/// <summary>Pastas por usuário do Windows. Nada é gravado fora de %LOCALAPPDATA%\UnionWorld\Windows.</summary>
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
    public void Ensure() => Directory.CreateDirectory(Root);
}
