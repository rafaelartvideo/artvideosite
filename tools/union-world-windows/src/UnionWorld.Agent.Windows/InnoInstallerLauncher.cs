using System.Diagnostics;
using UnionWorld.Agent.Core;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Instala a atualização com o próprio instalador Inno (por usuário, silencioso). O agente precisa sair antes (o instalador
/// espera o mutex do agente), então o instalador é iniciado por um intermediário que aguarda alguns segundos e o agente encerra.
/// Configurações e vínculo ficam em %LOCALAPPDATA%\UnionWorld\Windows e não são tocados.
/// </summary>
public sealed class InnoInstallerLauncher(Action exitApplication) : IInstallerLauncher
{
    public void LaunchSilentAndExit(string installerPath)
    {
        if (!File.Exists(installerPath) || !installerPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) throw new FileNotFoundException("Instalador ausente.");
        var info = new ProcessStartInfo("cmd.exe")
        {
            Arguments = $"/c ping -n 4 127.0.0.1 >nul & \"{installerPath}\" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=startup",
            UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
        };
        Process.Start(info);
        exitApplication();
    }
}
