using System.Runtime.InteropServices;

namespace UnionWorld.PrintAgent;

internal static class StartupPreference
{
    private static string InstalledPath => Path.Combine(ServerConfigStore.DirectoryPath,"app","UnionWorld-PrintAgent.exe");
    private static string ShortcutPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),"Union Print Agent.lnk");
    public static bool IsInstalled => string.Equals(Path.GetFullPath(Environment.ProcessPath ?? ""),Path.GetFullPath(InstalledPath),StringComparison.OrdinalIgnoreCase)&&File.Exists(InstalledPath);
    public static bool Enabled => File.Exists(ShortcutPath);
    public static void SetEnabled(bool enabled)
    {
        if(!IsInstalled)throw new InvalidOperationException("Instale o agente antes de configurar a inicialização automática.");
        if(!enabled){File.Delete(ShortcutPath);return;}
        var shellType=Type.GetTypeFromProgID("WScript.Shell")??throw new InvalidOperationException("Atalhos do Windows indisponíveis.");
        object? shell=null,shortcut=null;
        try{
            shell=Activator.CreateInstance(shellType)??throw new InvalidOperationException("Não foi possível acessar os atalhos.");
            dynamic wsh=shell;
            Directory.CreateDirectory(Path.GetDirectoryName(ShortcutPath)!);
            shortcut=wsh.CreateShortcut(ShortcutPath);
            dynamic link=shortcut;
            link.TargetPath=InstalledPath;
            link.Arguments="--background";
            link.WorkingDirectory=Path.GetDirectoryName(InstalledPath)!;
            link.Description="Union World - servidor de impressão";
            link.Save();
            if(!File.Exists(ShortcutPath))throw new IOException("O Windows não salvou o atalho.");
        }finally{
            if(shortcut!=null&&Marshal.IsComObject(shortcut))Marshal.FinalReleaseComObject(shortcut);
            if(shell!=null&&Marshal.IsComObject(shell))Marshal.FinalReleaseComObject(shell);
        }
    }
}
