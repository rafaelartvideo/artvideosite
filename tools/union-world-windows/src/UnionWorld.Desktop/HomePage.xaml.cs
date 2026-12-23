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

    void Refresh()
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

    void OnStart(object sender, RoutedEventArgs e) { Services.StartAgent(); Refresh(); }
    void OnStop(object sender, RoutedEventArgs e) { Services.StopAgent(); Refresh(); }
}
