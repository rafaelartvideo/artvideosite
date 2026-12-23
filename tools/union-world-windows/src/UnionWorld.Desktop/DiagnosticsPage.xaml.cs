using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace UnionWorld.Desktop;

public sealed partial class DiagnosticsPage : Page
{
    public DiagnosticsPage() => InitializeComponent();

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        PathsText.Text = "Dados locais: " + Services.Paths.Root;
        LinkedText.Text = "Vinculado: " + (Services.IsLinked() ? "sim" : "não") + " · Agente em execução: " + (Services.AgentRunning() ? "sim" : "não");
        try
        {
            var lines = File.Exists(Services.Paths.Log) ? File.ReadLines(Services.Paths.Log).TakeLast(200) : Enumerable.Empty<string>();
            LogBox.Text = string.Join(Environment.NewLine, lines);
        }
        catch (IOException) { LogBox.Text = "Registro indisponível no momento."; }
    }
}
