using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;

namespace UnionWorld.Desktop;

public sealed partial class PrintPage : Page
{
    public PrintPage()
    {
        InitializeComponent();
        Loaded += (_, _) => Refresh();
    }

    void Refresh_Click(object sender, RoutedEventArgs args) => Refresh();

    void Refresh()
    {
        Printers.ItemsSource = Array.Empty<string>();
        if (!Services.AgentRunning()) { StatusText.Text = "Agente parado"; return; }
        try
        {
            var path = Path.Combine(Services.Paths.Root, "print-status.json");
            var data = JsonNode.Parse(File.ReadAllText(path));
            if (!DateTimeOffset.TryParse(data?["at"]?.GetValue<string>(), out var at) || DateTimeOffset.UtcNow - at > TimeSpan.FromMinutes(3))
            { StatusText.Text = "Aguardando sincronização da impressão"; return; }
            StatusText.Text = data?["status"]?.GetValue<string>() ?? "Aguardando sincronização";
            Printers.ItemsSource = (data?["printers"] as JsonArray)?.Select(x => x?.GetValue<string>() ?? "").Where(x => x.Length > 0).ToArray() ?? Array.Empty<string>();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        { StatusText.Text = "Aguardando sincronização da impressão"; }
    }
}
