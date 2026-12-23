using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using UnionWorld.Agent.Core;

namespace UnionWorld.Desktop;

public sealed partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        ExtendsContentIntoTitleBar = false;
        var linked = Services.IsLinked();
        Nav.SelectedItem = Nav.MenuItems[linked ? 0 : 1];
    }

    void OnSelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        var tag = (args.SelectedItem as NavigationViewItem)?.Tag as string;
        ContentFrame.Navigate(tag switch { "link" => typeof(LinkPage), "diagnostics" => typeof(DiagnosticsPage), _ => typeof(HomePage) });
    }
}

/// <summary>Serviços compartilhados da interface: caminhos, armazenamento protegido e o processo do agente.</summary>
static class Services
{
    public static readonly AppPaths Paths = new();
    public static Agent.Windows.DpapiSecretStore Secrets { get; } = new(Paths.Credentials);

    public static bool IsLinked()
    {
        try { return Secrets.Load() is { } bytes && DeviceCredentials.Deserialize(bytes)?.IsTrusted(OfficialProject.Url) == true; }
        catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or InvalidDataException or System.Text.Json.JsonException) { return false; }
    }

    public static string AgentExecutable => Path.Combine(AppContext.BaseDirectory, "UnionWorld-Agent.exe");

    public static bool AgentRunning() => System.Diagnostics.Process.GetProcessesByName("UnionWorld-Agent").Length > 0;

    public static void StartAgent()
    {
        if (AgentRunning() || !File.Exists(AgentExecutable)) return;
        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(AgentExecutable, "--background") { UseShellExecute = false, CreateNoWindow = true });
    }

    public static void StopAgent()
    {
        foreach (var process in System.Diagnostics.Process.GetProcessesByName("UnionWorld-Agent"))
        {
            try { process.Kill(); } catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            process.Dispose();
        }
    }
}
