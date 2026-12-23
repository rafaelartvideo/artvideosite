using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Windows;

namespace UnionWorld.Desktop;

public sealed partial class SettingsPage : Page
{
    static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(35) };
    bool loading;

    public SettingsPage() => InitializeComponent();

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        loading = true;
        var settings = Services.Settings;
        var linked = Services.IsLinked();
        AutoStartSwitch.IsOn = AutoStart.IsEnabled(); AutoStartSwitch.IsEnabled = linked;
        NotifySwitch.IsOn = settings.Notifications;
        TraySwitch.IsOn = settings.CloseToTray;
        UnlinkButton.IsEnabled = linked;
        if (!linked) Show(InfoBarSeverity.Informational, "Este computador não está vinculado.");
        loading = false;
    }

    void Show(InfoBarSeverity severity, string text) { Message.Severity = severity; Message.Message = text; Message.IsOpen = true; }

    void OnAutoStartToggled(object sender, RoutedEventArgs e) { if (!loading) AutoStart.Set(AutoStartSwitch.IsOn, Services.AgentExecutable); }
    void OnNotifyToggled(object sender, RoutedEventArgs e) { if (!loading) Services.SaveSettings(Services.Settings with { Notifications = NotifySwitch.IsOn }); }
    void OnTrayToggled(object sender, RoutedEventArgs e) { if (!loading) Services.SaveSettings(Services.Settings with { CloseToTray = TraySwitch.IsOn }); }

    /// <summary>
    /// Desvinculação autorizada: só uma conta com permissão no CRM revoga o computador. A ordem importa: primeiro o CRM revoga
    /// (se falhar, nada local é apagado e dá para tentar de novo); só então o agente é parado e as credenciais locais são apagadas.
    /// </summary>
    async void OnUnlink(object sender, RoutedEventArgs e)
    {
        var credentials = Services.Credentials();
        if (credentials is null) { Show(InfoBarSeverity.Informational, "Este computador não está vinculado."); return; }
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot, Title = "Desvincular este computador?",
            Content = "O computador deixará de aparecer como ativo no CRM e este aplicativo perderá o vínculo. Para voltar a usar, será preciso vincular novamente.",
            PrimaryButtonText = "Desvincular", CloseButtonText = "Cancelar", DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;

        UnlinkButton.IsEnabled = false; Progress.IsActive = true; Message.IsOpen = false;
        string? token = null;
        var account = new AccountLinkClient(Http, OfficialProject.Url, OfficialProject.PublishableKey);
        try
        {
            token = await account.SignInAsync(EmailBox.Text, PasswordBox.Password);
            PasswordBox.Password = "";
            await account.RevokeAsync(token, credentials.WorkstationId);
            Services.StopAgent();
            Services.Secrets.Delete();
            EmailBox.Text = "";
            Show(InfoBarSeverity.Success, "Computador desvinculado. Para usar novamente, vincule-o em Vincular computador.");
        }
        catch (EnrollmentException ex) { Show(InfoBarSeverity.Error, ex.Message); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { Show(InfoBarSeverity.Error, "Falha de comunicação com o CRM. Nada foi alterado; tente novamente."); }
        finally
        {
            PasswordBox.Password = "";
            if (token is not null) await account.SignOutAsync(token);
            Progress.IsActive = false;
            UnlinkButton.IsEnabled = Services.IsLinked();
        }
    }
}
