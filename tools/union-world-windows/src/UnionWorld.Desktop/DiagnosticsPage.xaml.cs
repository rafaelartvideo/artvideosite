using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace UnionWorld.Desktop;

public sealed partial class DiagnosticsPage : Page
{
    public DiagnosticsPage() => InitializeComponent();

    static string YesNo(bool? value) => value == true ? "ativo" : "desligado";

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        PathsText.Text = Services.Paths.Root;
        var linked = Services.IsLinked();
        LinkedText.Text = linked ? "vinculado" : "não vinculado";
        try
        {
            var lines = File.Exists(Services.Paths.Log) ? File.ReadLines(Services.Paths.Log).TakeLast(200) : Enumerable.Empty<string>();
            LogBox.Text = string.Join(Environment.NewLine, lines);
        }
        catch (IOException) { LogBox.Text = "Registro indisponível no momento."; }

        JsonObject? snapshot = null;
        try { snapshot = await Services.SnapshotAsync(); } catch (IOException) { }
        if (snapshot is null)
        {
            ConnectionText.Text = Services.AgentRunning() ? "o agente não respondeu" : "o agente não está em execução";
            ModulesText.Text = CaptureText.Text = LiveText.Text = MonitorsText.Text = UpdateText.Text = "—";
            return;
        }
        var status = snapshot["status"] as JsonObject;
        ConnectionText.Text = (snapshot["revoked"]?.GetValue<bool>() == true ? "computador desvinculado no CRM"
            : status?["state"]?.GetValue<string>() switch
            {
                "online" => "conectado", "offline" => "sem conexão",
                "auth-error" => "sessão expirada ou credenciais rejeitadas: vincule novamente",
                "revoked" => "computador desvinculado no CRM", _ => "iniciando",
            })
            + (DateTimeOffset.TryParse(status?["last_sync"]?.GetValue<string>(), out var sync) ? " · última sincronização " + sync.ToLocalTime().ToString("g") : "");
        var modules = snapshot["modules"] as JsonObject;
        ModulesText.Text = $"impressão: {YesNo(modules?["print"]?.GetValue<bool>())} · monitoramento: {YesNo(modules?["monitoring"]?.GetValue<bool>())}";
        var screen = snapshot["screen"] as JsonObject; var capture = snapshot["capture"] as JsonObject;
        CaptureText.Text = $"método: {screen?["backend"]?.GetValue<string>() ?? "—"} · capturas periódicas: {YesNo(screen?["capture_enabled"]?.GetValue<bool>())}"
            + (capture?["last_result"]?.GetValue<string>() is { Length: > 0 } last ? " · última: " + last : "");
        var live = snapshot["live"] as JsonObject;
        LiveText.Text = live?["active"]?.GetValue<bool>() == true
            ? $"em andamento · {live["path"]?.GetValue<string>() ?? "?"} · {(live["encoder"]?.GetValue<string>() is { Length: > 0 } enc ? enc.ToUpperInvariant() : "?")} · {live["fps"]?.GetValue<double>() ?? 0:0.#} quadros/s · {live["kbps"]?.GetValue<int>() ?? 0} kbps"
            : $"nenhuma sessão · visualização ao vivo: {YesNo(screen?["live_enabled"]?.GetValue<bool>())}" + (live?["note"]?.GetValue<string>() is { Length: > 0 } note ? " · " + note : "");
        MonitorsText.Text = snapshot["monitors"] is JsonArray monitors && monitors.Count > 0
            ? string.Join(" · ", monitors.OfType<JsonObject>().Select(m => $"{m["name"]?.GetValue<string>()} {m["width"]?.GetValue<int>()}×{m["height"]?.GetValue<int>()}" + (m["primary"]?.GetValue<bool>() == true ? " (principal)" : "")))
            : "nenhum monitor detectado";
        var update = snapshot["update"] as JsonObject;
        UpdateText.Text = update is null ? "—" : $"{update["installed"]?.GetValue<string>()} → {(UpdatesPage.Describe(update["phase"]?.GetValue<string>() ?? "idle", update["target"]?.GetValue<string>()).Title)}";
    }
}
