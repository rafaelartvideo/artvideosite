using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Ipc;

namespace UnionWorld.Desktop;

public sealed partial class MainWindow : Window
{
    public static readonly string[] Pages = ["home", "print", "updates", "link", "diagnostics", "settings", "about"];

    public MainWindow(string? page = null)
    {
        InitializeComponent();
        ExtendsContentIntoTitleBar = false;
        GoTo = Show;
        Show(page ?? (Services.IsLinked() ? "home" : "link"));
        // Fechar a janela só libera a interface (o agente continua na bandeja). Quem desligou "manter na bandeja" encerra também o agente.
        Closed += (_, _) => { if (!Services.Settings.CloseToTray) Services.StopAgent(); };
    }

    void Show(string page)
    {
        var item = Nav.MenuItems.Concat(Nav.FooterMenuItems).OfType<NavigationViewItem>().FirstOrDefault(i => (i.Tag as string) == page);
        Nav.SelectedItem = item ?? Nav.MenuItems[0];
    }

    /// <summary>Segunda abertura do aplicativo: traz esta janela para a frente na página pedida.</summary>
    /// <summary>Ir para uma página a partir de outra (por exemplo, o aviso de atualização da página inicial).</summary>
    public static Action<string>? GoTo { get; private set; }

    public void BringToFront(string? page)
    {
        if (page is not null) Show(page);
        Activate();
    }

    void OnSelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        var tag = (args.SelectedItem as NavigationViewItem)?.Tag as string;
        ContentFrame.Navigate(tag switch
        {
            "print" => typeof(PrintPage), "link" => typeof(LinkPage), "diagnostics" => typeof(DiagnosticsPage), "updates" => typeof(UpdatesPage),
            "settings" => typeof(SettingsPage), "about" => typeof(AboutPage), _ => typeof(HomePage),
        });
    }
}

/// <summary>Serviços compartilhados da interface: caminhos, armazenamento protegido e o processo do agente.</summary>
static class Services
{
    public static readonly AppPaths Paths = new();
    public static Agent.Windows.DpapiSecretStore Secrets { get; } = new(Paths.Credentials);

    /// <summary>Preferências do usuário (settings.json). Relidas a cada acesso: o arquivo é pequeno e só a interface o altera.</summary>
    public static UserSettings Settings => UserSettings.Load(Paths.Settings);
    public static void SaveSettings(UserSettings settings) => settings.Save(Paths.Settings);

    public static bool IsLinked()
    {
        try { return Secrets.Load() is { } bytes && DeviceCredentials.Deserialize(bytes)?.IsTrusted(OfficialProject.Url) == true; }
        catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or InvalidDataException or System.Text.Json.JsonException) { return false; }
    }

    public static DeviceCredentials? Credentials()
    {
        try { return Secrets.Load() is { } bytes ? DeviceCredentials.Deserialize(bytes) : null; }
        catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or InvalidDataException or System.Text.Json.JsonException) { return null; }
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

    /// <summary>Foto do agente em execução (pipe local restrito ao usuário). Nulo quando o agente não está rodando.</summary>
    public static async Task<JsonObject?> SnapshotAsync()
    {
        var response = await AgentPipe.RequestAsync("snapshot", CancellationToken.None).ConfigureAwait(true);
        return response?["ok"]?.GetValue<bool>() == true ? response["data"] as JsonObject : null;
    }

    public static Task<JsonObject?> CommandAsync(string command) => AgentPipe.RequestAsync(command, CancellationToken.None);

    /// <summary>Versão em execução (a mesma do agente: os dois são publicados juntos).</summary>
    public static string Version => typeof(Services).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";

    // Pedido de página de uma segunda abertura (arquivo minúsculo na pasta de dados, lido e apagado pela janela aberta).
    static string RequestFile => Path.Combine(Paths.Root, "ui-request.txt");
    public static void WritePageRequest(string page) { try { Directory.CreateDirectory(Paths.Root); File.WriteAllText(RequestFile, page); } catch (IOException) { } }
    public static string? TakePageRequest()
    {
        try
        {
            if (!File.Exists(RequestFile)) return null;
            var page = File.ReadAllText(RequestFile).Trim(); File.Delete(RequestFile);
            return MainWindow.Pages.Contains(page) ? page : null;
        }
        catch (IOException) { return null; }
    }
}

