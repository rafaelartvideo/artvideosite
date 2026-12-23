using System.Diagnostics;
using System.Reflection;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace UnionWorld.Desktop;

public sealed partial class AboutPage : Page
{
    public AboutPage()
    {
        InitializeComponent();
        var assembly = typeof(AboutPage).Assembly;
        VersionText.Text = Services.Version;
        // Versão informacional (quando a compilação grava o commit) e data do executável: nada inventado, só o que o arquivo informa.
        var informational = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "";
        var exe = Path.Combine(AppContext.BaseDirectory, "UnionWorld.exe");
        var built = File.Exists(exe) ? File.GetLastWriteTime(exe).ToString("g") : "—";
        BuildText.Text = (informational.Contains('+') ? informational.Split('+')[1][..Math.Min(12, informational.Split('+')[1].Length)] + " · " : "") + built;
        InstallText.Text = AppContext.BaseDirectory + (Services.Paths.AppDir.TrimEnd('\\').Equals(AppContext.BaseDirectory.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase) ? " (por usuário)" : "");
        DataText.Text = Services.Paths.Root;
        SystemText.Text = $"{System.Runtime.InteropServices.RuntimeInformation.OSDescription} · {System.Runtime.InteropServices.RuntimeInformation.OSArchitecture}";
    }

    void OnOpenData(object sender, RoutedEventArgs e)
    {
        try { Process.Start(new ProcessStartInfo("explorer.exe", "\"" + Services.Paths.Root + "\"") { UseShellExecute = true }); }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException) { }
    }
}
