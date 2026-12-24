using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Windows;

namespace UnionWorld.Desktop;

public sealed partial class HomePage : Page
{
    readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromSeconds(5) };
    bool loading;

    public HomePage()
    {
        InitializeComponent();
        timer.Tick += (_, _) => Refresh();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e) { Refresh(); timer.Start(); }
    protected override void OnNavigatedFrom(NavigationEventArgs e) => timer.Stop();

    async void Refresh()
    {
        loading = true;
        var linked = Services.IsLinked();
        var running = Services.AgentRunning();
        var status = AgentStatus.Read(Services.Paths.Status);
        if (status is not null && status.IsStale(DateTimeOffset.UtcNow, TimeSpan.FromMinutes(5)) && !running) status = null;
        if (!linked)
        {
            StateBar.Severity = InfoBarSeverity.Warning; StateBar.Title = "Computador não vinculado";
            StateBar.Message = "Use a opção Vincular computador com o código gerado no CRM.";
        }
        else if (!running)
        {
            StateBar.Severity = InfoBarSeverity.Warning; StateBar.Title = "Agente parado"; StateBar.Message = "Clique em Iniciar agente.";
        }
        else
        {
            (StateBar.Severity, StateBar.Title) = (status?.State) switch
            {
                "online" => (InfoBarSeverity.Success, "Conectado"),
                "offline" => (InfoBarSeverity.Warning, "Sem conexão"),
                "revoked" => (InfoBarSeverity.Error, "Computador desvinculado no CRM"),
                "auth-error" => (InfoBarSeverity.Error, "Credenciais rejeitadas"),
                _ => (InfoBarSeverity.Informational, "Iniciando"),
            };
            StateBar.Message = status?.Message ?? "Aguardando o primeiro status do agente.";
        }
        StationText.Text = status?.WorkstationName ?? "—";
        SyncText.Text = status?.LastSyncUtc?.ToLocalTime().ToString("g") ?? "—";
        MonitoringText.Text = status is null ? "—" : status.MonitoringActive ? "Ativo (política da empresa)" : "Desativado pela empresa";
        QueueText.Text = status?.PendingEvents.ToString() ?? "—";
        VersionText.Text = status?.AgentVersion ?? "—";
        // Atualização disponível e módulos ativos vêm do agente (mesmo canal local do Diagnóstico); sem agente, fica sem o aviso.
        UpdateBar.IsOpen = false; ModulesText.Text = "—";
        var liveActive = false;
        if (running)
        {
            try
            {
                var snapshot = await Services.SnapshotAsync();
                var modules = snapshot?["modules"] as System.Text.Json.Nodes.JsonObject;
                if (modules is not null) ModulesText.Text = $"impressão: {(modules["print"]?.GetValue<bool>() == true ? "ativa" : "desligada")} · monitoramento: {(modules["monitoring"]?.GetValue<bool>() == true ? "ativo" : "desligado")}";
                var screen = snapshot?["screen"] as System.Text.Json.Nodes.JsonObject;
                if (screen is not null && modules?["monitoring"]?.GetValue<bool>() == true)
                    ModulesText.Text += $" · tela ao vivo: {(screen["live_enabled"]?.GetValue<bool>() == true ? "permitida" : "desligada")} · capturas: {(screen["capture_enabled"]?.GetValue<bool>() == true ? "ativas" : "desligadas")}";
                var live = snapshot?["live"] as System.Text.Json.Nodes.JsonObject;
                if (live?["active"]?.GetValue<bool>() == true)
                {
                    liveActive = true;
                    var support = live["mode"]?.GetValue<string>() == "support";
                    LiveBar.Title = support ? "Suporte remoto em andamento" : "Sua tela está sendo transmitida";
                    LiveBar.Message = "Visualizado por " + (live["viewer"]?.GetValue<string>() ?? "um gestor") + ".";
                }
                var update = snapshot?["update"] as System.Text.Json.Nodes.JsonObject;
                var phase = update?["phase"]?.GetValue<string>() ?? "idle";
                if (phase is not ("idle" or "up_to_date" or "checking"))
                {
                    var (severity, title) = UpdatesPage.Describe(phase, update?["target"]?.GetValue<string>());
                    UpdateBar.Severity = severity; UpdateBar.Title = title; UpdateBar.IsOpen = true;
                }
            }
            catch (IOException) { }
        }
        LiveBar.IsOpen = liveActive;
        AutoStartSwitch.IsOn = AutoStart.IsEnabled();
        AutoStartSwitch.IsEnabled = linked;
        StartButton.IsEnabled = linked && !running;
        StopButton.IsEnabled = running;
        loading = false;
    }

    void OnAutoStartToggled(object sender, RoutedEventArgs e)
    {
        if (loading) return;
        AutoStart.Set(AutoStartSwitch.IsOn, Services.AgentExecutable);
    }

    async void OnEndLive(object sender, RoutedEventArgs e) { await Services.CommandAsync("live_end"); LiveBar.IsOpen = false; }

    void OnOpenUpdates(object sender, RoutedEventArgs e) => MainWindow.GoTo?.Invoke("updates");

    void OnStart(object sender, RoutedEventArgs e) { Services.StartAgent(); Refresh(); }
    void OnStop(object sender, RoutedEventArgs e) { Services.StopAgent(); Refresh(); }
}
