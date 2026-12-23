using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Rtc;
using UnionWorld.Agent.Windows;

namespace UnionWorld.Agent;

/// <summary>
/// Agente em segundo plano na sessão interativa do usuário (a captura de tela precisa dela; um serviço do Windows não vê a área
/// de trabalho do usuário). Tem apenas o ícone na bandeja e o aviso de transmissão; a interface completa é o UnionWorld.exe.
/// Uma instância por usuário do Windows.
/// </summary>
static class Program
{
    [STAThread]
    static int Main()
    {
        using var mutex = new Mutex(true, @"Local\UnionWorld.Agent", out var first);
        if (!first) return 0;
        var paths = new AppPaths();
        paths.Ensure();
        var version = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "0.1.0";
        var log = (string line) => WriteLog(paths.Log, line);
        var publish = (AgentStatus status) => { try { AgentStatus.Write(paths.Status, status); } catch (IOException) { } };

        var secrets = new DpapiSecretStore(paths.Credentials);
        DeviceCredentials? credentials;
        try { credentials = secrets.Load() is { } bytes ? DeviceCredentials.Deserialize(bytes) : null; }
        catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or InvalidDataException or System.Text.Json.JsonException)
        { log("credenciais ilegíveis: " + e.GetType().Name); credentials = null; }
        if (credentials is null || !credentials.IsTrusted(OfficialProject.Url))
        {
            publish(new AgentStatus("unlinked", "Computador ainda não vinculado. Abra o Union World e use o código do CRM.", null, version, null, false, 0, DateTimeOffset.UtcNow));
            return 0;
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using var cts = new CancellationTokenSource();
        var appFolder = AppContext.BaseDirectory;
        using var tray = new TrayHost(appFolder, () => cts.Cancel());
        var clock = new SystemClock();

        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
        using var updateHttp = new HttpClient { Timeout = TimeSpan.FromMinutes(15) }; // o download passa por redirecionamento do GitHub; a assinatura e o SHA-256 garantem o conteúdo
        using var store = new SqlitePendingStore(paths.Queue);
        var api = new SupabaseDeviceApi(http, credentials, clock);
        var screen = new GdiScreenCapture();
        var telemetry = new WindowsTelemetry();
        var indicator = new WinFormsSharingIndicator(tray.Marshal);
        using var realtime = new DisposableRealtime(new RealtimeClient(credentials.Url, credentials.PublicKey, ct => api.AccessTokenAsync(ct), null, log));
        var live = new LiveSessionManager(api, realtime.Client, screen, indicator, new SipSorceryPeerFactory(), log);
        live.StatusChanged += s => tray.SetLive(s.Active, s.Viewer);
        var services = new ScreenServices
        {
            Live = live, Screen = screen, Telemetry = telemetry.Read,
            Capture = new CaptureScheduler(api, screen, clock, log),
            Update = new UpdateService(updateHttp, OfficialProject.UpdateManifestUrl, OfficialProject.UpdatePublicKey, paths.Updates,
                new InnoInstallerLauncher(() => cts.Cancel()), clock, log),
        };
        var runtime = new AgentRuntime(api, new WindowsHostProbe(), store, clock, version, status => { publish(status); tray.SetStatus(status); }, log, services);

        var control = new ControlChannel(realtime.Client, credentials.WorkstationId, log);
        control.LiveRequested += id => live.Start(id);
        control.LiveEnded += id => live.Stop("server_end", id);
        realtime.Client.Start();

        // Suspensão, hibernação e troca de sessão encerram a transmissão: nada continua sendo capturado com o computador dormindo.
        PowerModeChangedEventHandler onPower = (_, e) => { if (e.Mode == PowerModes.Suspend) live.Stop("suspend"); };
        SessionSwitchEventHandler onSession = (_, e) => { if (e.Reason is SessionSwitchReason.SessionLogoff or SessionSwitchReason.RemoteDisconnect or SessionSwitchReason.ConsoleDisconnect) live.Stop("session_switch"); };
        SystemEvents.PowerModeChanged += onPower; SystemEvents.SessionSwitch += onSession;

        var work = Task.Run(async () =>
        {
            try { await Task.WhenAny(runtime.RunAsync(cts.Token), control.RunAsync(cts.Token)).ConfigureAwait(false); }
            catch (Exception e) { log("agente: " + e.GetType().Name + " " + e.Message); }
            finally { cts.Cancel(); tray.Marshal.BeginInvoke(Application.ExitThread); }
        });
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        cts.Token.Register(() => { try { tray.Marshal.BeginInvoke(Application.ExitThread); } catch (Exception) { } });
        Application.Run(tray);
        SystemEvents.PowerModeChanged -= onPower; SystemEvents.SessionSwitch -= onSession;
        try { work.Wait(TimeSpan.FromSeconds(10)); } catch (AggregateException) { }
        if (runtime.Revoked)
        {
            secrets.Delete(); // computador desvinculado: descarta a identidade local
            log("computador revogado no CRM; credenciais removidas");
        }
        return 0;
    }

    /// <summary>Registro local com rotação (1 MB, uma geração anterior): o agente nunca cresce sem limite em disco.</summary>
    static void WriteLog(string path, string line)
    {
        try
        {
            var info = new FileInfo(path);
            if (info.Exists && info.Length > 1_000_000) File.Move(path, path + ".1", true);
            File.AppendAllText(path, $"{DateTimeOffset.Now:O} {line}{Environment.NewLine}");
        }
        catch (IOException) { }
    }

    sealed class DisposableRealtime(RealtimeClient client) : IDisposable
    {
        public RealtimeClient Client { get; } = client;
        public void Dispose() => Client.DisposeAsync().AsTask().Wait(TimeSpan.FromSeconds(3));
    }
}
