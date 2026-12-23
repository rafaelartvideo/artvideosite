using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace UnionWorld.Desktop;

public sealed partial class UpdatesPage : Page
{
    static readonly string[] InstallablePhases = ["available", "ready", "waiting_confirmation", "waiting_window", "waiting_busy"];
    // Só consulta o agente enquanto a página está à vista (2 s); fora dela nada roda.
    readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromSeconds(2) };
    bool loading;

    public UpdatesPage()
    {
        InitializeComponent();
        timer.Tick += async (_, _) => await RefreshAsync();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e) { await RefreshAsync(); timer.Start(); }
    protected override void OnNavigatedFrom(NavigationEventArgs e) => timer.Stop();

    /// <summary>Texto da fase para a pessoa; o código vem do agente (mesmo vocabulário reportado ao CRM).</summary>
    public static (InfoBarSeverity Severity, string Title) Describe(string phase, string? target) => phase switch
    {
        "up_to_date" => (InfoBarSeverity.Success, "O Union World está atualizado"),
        "available" => (InfoBarSeverity.Informational, $"Atualização {target} disponível"),
        "downloading" => (InfoBarSeverity.Informational, $"Baixando a versão {target}"),
        "ready" => (InfoBarSeverity.Success, $"Versão {target} pronta para instalar"),
        "waiting_confirmation" => (InfoBarSeverity.Warning, $"Versão {target} baixada: aguardando a sua confirmação"),
        "waiting_window" => (InfoBarSeverity.Informational, $"Versão {target} será instalada na janela de horário da empresa"),
        "waiting_busy" => (InfoBarSeverity.Informational, $"Versão {target} será instalada quando o computador estiver livre"),
        "installing" => (InfoBarSeverity.Informational, $"Instalando a versão {target}. O aplicativo reinicia sozinho."),
        "failed" => (InfoBarSeverity.Error, "A atualização falhou"),
        "paused" => (InfoBarSeverity.Warning, "Esta versão está pausada pela empresa"),
        "blocked" => (InfoBarSeverity.Warning, "Esta versão foi bloqueada e não será instalada"),
        "elevation_required" => (InfoBarSeverity.Warning, "Instalação por máquina: atualização automática indisponível"),
        _ => (InfoBarSeverity.Informational, "Aguardando a verificação"),
    };

    static string ModeLabel(string? mode) => mode switch
    {
        "download_confirm" => "Baixa automaticamente e pergunta antes de instalar",
        "manual" => "Somente quando alguém pedir",
        _ => "Automática, fora de transmissões e de trabalho em andamento",
    };

    async Task RefreshAsync()
    {
        JsonObject? snapshot;
        try { snapshot = await Services.SnapshotAsync(); }
        catch (Exception e) when (e is IOException or InvalidOperationException) { snapshot = null; }
        loading = true;
        var settings = Services.Settings;
        PreferenceBox.SelectedIndex = settings.UpdateMode switch { "download_confirm" => 1, "manual" => 2, _ => 0 };
        loading = false;

        if (snapshot is null || snapshot["update"] is not JsonObject update)
        {
            var linked = Services.IsLinked();
            StateBar.Severity = InfoBarSeverity.Warning;
            StateBar.Title = linked ? "O agente não está em execução" : "Computador não vinculado";
            StateBar.Message = linked ? "As atualizações são verificadas pelo agente. Clique em Iniciar agente." : "Vincule este computador à empresa para receber atualizações automáticas.";
            InstalledText.Text = Services.Version; AvailableText.Text = "—"; CheckedText.Text = "—"; ModeText.Text = "—";
            DownloadBar.Visibility = Visibility.Collapsed; NotesPanel.Visibility = Visibility.Collapsed;
            CheckButton.IsEnabled = false; InstallButton.Visibility = Visibility.Collapsed;
            StartButton.Visibility = linked ? Visibility.Visible : Visibility.Collapsed;
            return;
        }

        StartButton.Visibility = Visibility.Collapsed;
        var phase = update["phase"]?.GetValue<string>() ?? "idle";
        var target = update["target"]?.GetValue<string>();
        (StateBar.Severity, StateBar.Title) = Describe(phase, target);
        StateBar.Message = phase == "failed" || phase == "elevation_required" ? update["message"]?.GetValue<string>() ?? "" : "";
        InstalledText.Text = update["installed"]?.GetValue<string>() ?? Services.Version;
        AvailableText.Text = target ?? (phase == "up_to_date" ? "nenhuma versão mais nova" : "—");
        CheckedText.Text = DateTimeOffset.TryParse(update["checked_at"]?.GetValue<string>(), out var at) ? at.ToLocalTime().ToString("g") : "ainda não verificado";
        ModeText.Text = ModeLabel(update["mode"]?.GetValue<string>()) + (update["channel"]?.GetValue<string>() == "prerelease" ? " · canal de prévia" : "");
        DownloadBar.Visibility = phase == "downloading" ? Visibility.Visible : Visibility.Collapsed;
        DownloadBar.Value = update["progress"]?.GetValue<int>() ?? 0;
        var notes = (update["notes"] as JsonArray)?.Select(n => n?.GetValue<string>()).Where(n => !string.IsNullOrWhiteSpace(n)).ToList() ?? [];
        NotesPanel.Visibility = notes.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        NotesText.Text = string.Join(Environment.NewLine, notes.Select(n => "• " + n));
        CheckButton.IsEnabled = phase is not ("downloading" or "installing");
        InstallButton.Visibility = InstallablePhases.Contains(phase) ? Visibility.Visible : Visibility.Collapsed;
    }

    async void OnCheck(object sender, RoutedEventArgs e)
    {
        CheckButton.IsEnabled = false;
        await Services.CommandAsync("update_check");
        await RefreshAsync();
    }

    async void OnInstall(object sender, RoutedEventArgs e)
    {
        InstallButton.IsEnabled = false;
        await Services.CommandAsync("update_approve");
        await RefreshAsync();
        InstallButton.IsEnabled = true;
    }

    async void OnStartAgent(object sender, RoutedEventArgs e) { Services.StartAgent(); await Task.Delay(1500); await RefreshAsync(); }

    void OnPreferenceChanged(object sender, SelectionChangedEventArgs e)
    {
        if (loading || PreferenceBox.SelectedItem is not ComboBoxItem item) return;
        var value = item.Tag as string;
        Services.SaveSettings(Services.Settings with { UpdateMode = string.IsNullOrEmpty(value) ? null : value });
    }
}
