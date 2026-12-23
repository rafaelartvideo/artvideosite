using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using UnionWorld.Agent.Core;

namespace UnionWorld.Desktop;

public sealed partial class LinkPage : Page
{
    static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(35) };
    IReadOnlyList<EnrollableOrganization> organizations = [];
    string? accountToken;

    public LinkPage()
    {
        InitializeComponent();
        NameBox.Text = Environment.MachineName;
        if (Services.IsLinked()) Show(InfoBarSeverity.Informational, "Este computador já está vinculado. Para vincular a outra empresa, revogue-o no CRM e vincule novamente.");
        Unloaded += async (_, _) => await EndAccountSessionAsync();
    }

    bool UsingAccount => ModeButtons.SelectedIndex == 0;

    void Show(InfoBarSeverity severity, string text)
    {
        Message.Severity = severity; Message.Message = text; Message.IsOpen = true;
    }

    void OnModeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (AccountPanel is null || CodePanel is null) return;
        AccountPanel.Visibility = UsingAccount ? Visibility.Visible : Visibility.Collapsed;
        CodePanel.Visibility = UsingAccount ? Visibility.Collapsed : Visibility.Visible;
        Message.IsOpen = false;
    }

    AccountLinkClient Account => new(Http, OfficialProject.Url, OfficialProject.PublishableKey);

    async Task EndAccountSessionAsync()
    {
        var token = accountToken; accountToken = null;
        PasswordBox.Password = "";
        if (token is not null) await Account.SignOutAsync(token);
    }

    async void OnSignIn(object sender, RoutedEventArgs e)
    {
        SignInButton.IsEnabled = false; Progress.IsActive = true; Message.IsOpen = false;
        try
        {
            await EndAccountSessionAsync();
            var client = Account;
            accountToken = await client.SignInAsync(EmailBox.Text, PasswordBox.Password);
            PasswordBox.Password = "";
            organizations = await client.OrganizationsAsync(accountToken);
            OrganizationBox.ItemsSource = organizations;
            OrganizationBox.Visibility = Visibility.Visible;
            if (organizations.Count == 0) { await EndAccountSessionAsync(); Show(InfoBarSeverity.Warning, "Sua conta não tem permissão para vincular computadores em nenhuma empresa."); }
            else { OrganizationBox.SelectedIndex = 0; Show(InfoBarSeverity.Success, organizations.Count == 1 ? "Conta verificada. Confira o nome do computador e vincule." : "Conta verificada. Escolha a empresa e vincule."); }
        }
        catch (EnrollmentException ex) { Show(InfoBarSeverity.Error, ex.Message); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { Show(InfoBarSeverity.Error, "Falha de comunicação com o CRM. Confira a internet e tente novamente."); }
        finally { SignInButton.IsEnabled = true; Progress.IsActive = false; }
    }

    async void OnLink(object sender, RoutedEventArgs e)
    {
        LinkButton.IsEnabled = false; Progress.IsActive = true; Message.IsOpen = false;
        try
        {
            string code;
            if (UsingAccount)
            {
                if (accountToken is null || OrganizationBox.SelectedItem is not EnrollableOrganization organization)
                { Show(InfoBarSeverity.Warning, "Entre com a sua conta e escolha a empresa antes de vincular."); return; }
                code = await Account.CreateCodeAsync(accountToken, organization.Id, NameBox.Text);
            }
            else code = CodeBox.Password;

            var probe = new Agent.Windows.WindowsHostProbe();
            var client = new EnrollmentClient(Http, OfficialProject.FunctionsUrl, OfficialProject.Url);
            var version = typeof(LinkPage).Assembly.GetName().Version?.ToString(3) ?? "0.1.0";
            var credentials = await client.EnrollAsync(code, OfficialProject.InstallId(Services.Paths), NameBox.Text, probe.Hostname, probe.OsDescription, version);
            Services.Secrets.Save(credentials.Serialize());
            CodeBox.Password = "";
            await EndAccountSessionAsync();
            Services.StartAgent();
            Show(InfoBarSeverity.Success, "Computador vinculado. O agente foi iniciado; acompanhe o status em Início.");
        }
        catch (EnrollmentException ex) { Show(InfoBarSeverity.Error, ex.Message); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        { Show(InfoBarSeverity.Error, "Falha de comunicação com o CRM. Confira a internet e tente novamente."); }
        finally { LinkButton.IsEnabled = true; Progress.IsActive = false; }
    }
}
