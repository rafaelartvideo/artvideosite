using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using UnionWorld.Agent.Core;

namespace UnionWorld.Desktop;

public sealed partial class LinkPage : Page
{
    static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(35) };

    public LinkPage()
    {
        InitializeComponent();
        NameBox.Text = Environment.MachineName;
        if (Services.IsLinked()) Show(InfoBarSeverity.Informational, "Este computador já está vinculado. Para vincular a outra empresa, revogue-o no CRM e gere um novo código.");
    }

    void Show(InfoBarSeverity severity, string text)
    {
        Message.Severity = severity; Message.Message = text; Message.IsOpen = true;
    }

    async void OnLink(object sender, RoutedEventArgs e)
    {
        LinkButton.IsEnabled = false; Progress.IsActive = true; Message.IsOpen = false;
        try
        {
            var probe = new Agent.Windows.WindowsHostProbe();
            var client = new EnrollmentClient(Http, OfficialProject.FunctionsUrl, OfficialProject.Url);
            var version = typeof(LinkPage).Assembly.GetName().Version?.ToString(3) ?? "0.1.0";
            var credentials = await client.EnrollAsync(CodeBox.Password, OfficialProject.InstallId(Services.Paths), NameBox.Text, probe.Hostname, probe.OsDescription, version);
            Services.Secrets.Save(credentials.Serialize());
            CodeBox.Password = "";
            Services.StartAgent();
            Show(InfoBarSeverity.Success, "Computador vinculado. O agente foi iniciado; acompanhe o status em Início.");
        }
        catch (EnrollmentException ex) { Show(InfoBarSeverity.Error, ex.Message); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        { Show(InfoBarSeverity.Error, "Falha de comunicação com o CRM. Confira a internet e tente novamente."); }
        finally { LinkButton.IsEnabled = true; Progress.IsActive = false; }
    }
}
