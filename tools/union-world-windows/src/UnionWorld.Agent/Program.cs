using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Ipc;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Core.Update;
using UnionWorld.Agent.Rtc;
using UnionWorld.Agent.Windows;

namespace UnionWorld.Agent;

/// <summary>
/// Agente em segundo plano na sessão interativa do usuário (a captura de tela precisa dela; um serviço do Windows não vê a área
/// de trabalho do usuário). Tem apenas o ícone na bandeja e o aviso de transmissão; a interface completa é o UnionWorld.exe.
/// Uma instância por usuário do Windows. O mesmo executável, copiado para fora da pasta do programa, também é o atualizador
/// independente (<c>--apply-update</c> e <c>--recover-update</c>).
/// </summary>
static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        var paths = new AppPaths();
        paths.Ensure();
        var log = (string line) => WriteLog(paths.Log, line);
#if UW_E2E_CRASH
        // Somente no teste ponta a ponta: simula uma versão nova que não consegue iniciar, para provar o rollback.
        if (!args.Contains("--apply-update") && !args.Contains("--recover-update")) return 99;
#endif
        if (args.Contains("--apply-update") || args.Contains("--recover-update")) return RunUpdater(args, paths);
        if (args.Contains("--self-test")) return RunSelfTest(paths);

        using var mutex = new Mutex(true, @"Local\UnionWorld.Agent", out var first);
        if (!first) return 0;
        var version = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "0.1.0";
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
        var clock = new SystemClock();
        var settingsCache = new SettingsCache(paths.Settings);
        UpdateService? updates = null;
        using var tray = new TrayHost(appFolder, () => cts.Cancel(), () => updates?.RequestCheck(), () => updates?.Approve());

        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
        using var updateHttp = new HttpClient { Timeout = TimeSpan.FromMinutes(30) }; // o download passa por redirecionamento do GitHub; assinatura, SHA-256 e origem garantem o conteúdo
        using var store = new SqlitePendingStore(paths.Queue);
        var api = new SupabaseDeviceApi(http, credentials, clock);
        using var screen = new ScreenCaptureService(log);
        var telemetry = new WindowsTelemetry();
        var indicator = new WinFormsSharingIndicator(tray.Marshal);
        using var realtime = new DisposableRealtime(new RealtimeClient(credentials.Url, credentials.PublicKey, ct => api.AccessTokenAsync(ct), null, log));
        var live = new LiveSessionManager(api, realtime.Client, screen, indicator, new SipSorceryPeerFactory(), log);
        live.StatusChanged += s => tray.SetLive(s.Active, s.Viewer);
        updates = new UpdateService(updateHttp, OfficialProject.ManifestUrl, OfficialProject.UpdatePublicKey, paths,
            new WindowsUpdateStarter(paths, () => cts.Cancel(), log), clock, version, OfficialProject.InstallId(paths), log);
        updates.StateChanged += state => { tray.SetInstallPending(state.Phase == UpdatePhase.WaitingConfirmation, state.Target); NotifyUpdate(tray, settingsCache, state); };
        var services = new ScreenServices
        {
            Live = live, Screen = screen, Telemetry = telemetry.Read,
            Capture = new CaptureScheduler(api, screen, clock, log),
            Update = updates,
            UiOpen = IsUiOpen,
            LocalUpdateMode = () => settingsCache.Current.LocalUpdateMode,
        };
        var runtime = new AgentRuntime(api, new WindowsHostProbe(), store, clock, version, status => { publish(status); tray.SetStatus(status); }, log, services);

        var control = new ControlChannel(realtime.Client, credentials.WorkstationId, log);
        control.LiveRequested += id => live.Start(id);
        control.LiveEnded += id => live.Stop("server_end", id);
        realtime.Client.Start();

        // Suspensão, hibernação e troca de sessão encerram a transmissão: nada continua sendo capturado com o computador dormindo.
        PowerModeChangedEventHandler onPower = (_, e) => { if (e.Mode == PowerModes.Suspend) live.Stop("suspend"); };
        SessionSwitchEventHandler onSession = (_, e) => { if (e.Reason is SessionSwitchReason.SessionLock or SessionSwitchReason.ConsoleDisconnect) screen.Release(); if (e.Reason is SessionSwitchReason.SessionLogoff or SessionSwitchReason.RemoteDisconnect or SessionSwitchReason.ConsoleDisconnect) live.Stop("session_switch"); };
        SystemEvents.PowerModeChanged += onPower; SystemEvents.SessionSwitch += onSession;

        var work = Task.Run(async () =>
        {
            try
            {
                await Task.WhenAny(runtime.RunAsync(cts.Token), control.RunAsync(cts.Token), AgentPipe.ServeAsync(runtime, cts.Token, log)).ConfigureAwait(false);
            }
            catch (Exception e) { log("agente: " + e.GetType().Name + " " + e.Message); }
            finally { cts.Cancel(); tray.Marshal.BeginInvoke(Application.ExitThread); }
        });
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        cts.Token.Register(() => { try { tray.Marshal.BeginInvoke(Application.ExitThread); } catch (Exception) { } });
        Application.Run(tray);
        SystemEvents.PowerModeChanged -= onPower; SystemEvents.SessionSwitch -= onSession;
        updates.Shutdown();
        try { work.Wait(TimeSpan.FromSeconds(10)); } catch (AggregateException) { }
        if (runtime.Revoked)
        {
            secrets.Delete(); // computador desvinculado: descarta a identidade local
            log("computador revogado no CRM; credenciais removidas");
        }
        return 0;
    }

    /// <summary>Atualizador independente: roda a partir da cópia em updater\, fora da pasta do programa que vai ser substituída.</summary>
    /// <summary>
    /// Autoteste de captura e codificação (sem rede, sem vínculo, sem enviar nada): captura o monitor principal, codifica alguns quadros em VP8
    /// e grava o resultado em self-test.json na pasta de dados. Serve para conferir o computador antes da distribuição e para o diagnóstico.
    /// </summary>
    static int RunSelfTest(AppPaths paths)
    {
        var result = new System.Text.Json.Nodes.JsonObject { ["version"] = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3), ["at"] = DateTimeOffset.UtcNow.ToString("O") };
        var ok = false;
        try
        {
            using var capture = new ScreenCaptureService();
            var monitors = capture.Monitors();
            result["monitors"] = monitors.Count;
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var first = capture.CaptureRaw(0, 1280);
            result["first_capture_ms"] = clock.ElapsedMilliseconds;
            result["capture_backend"] = capture.LastBackend;
            if (first is null) { result["error"] = "Nenhum quadro capturado (sessão bloqueada, sem monitor ou sem permissão)."; }
            else
            {
                result["width"] = first.Width; result["height"] = first.Height;
                using var encoder = new SIPSorceryMedia.Encoders.VpxVideoEncoder();
                encoder.TargetKbps = 1000;
                long bytes = 0; var count = 0; clock.Restart();
                for (var i = 0; i < 20; i++)
                {
                    var frame = capture.CaptureRaw(0, 1280);
                    if (frame is null) continue;
                    var data = encoder.EncodeVideo(frame.Width, frame.Height, frame.Bgra, SIPSorceryMedia.Abstractions.VideoPixelFormatsEnum.Bgra, SIPSorceryMedia.Abstractions.VideoCodecsEnum.VP8);
                    if (data is { Length: > 0 }) { bytes += data.Length; count++; }
                }
                result["encoder"] = "vp8"; result["encoded_frames"] = count; result["encoded_bytes"] = bytes;
                result["avg_capture_encode_ms"] = count > 0 ? Math.Round(clock.ElapsedMilliseconds / (double)count, 1) : null;
                ok = count > 0;
            }
        }
        catch (Exception e) { result["error"] = e.GetType().Name + ": " + e.Message; }
        result["ok"] = ok;
        try { File.WriteAllText(Path.Combine(paths.Root, "self-test.json"), result.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true })); } catch (IOException) { }
        return ok ? 0 : 1;
    }

    static int RunUpdater(string[] args, AppPaths paths)
    {
        using var mutex = new Mutex(true, @"Local\UnionWorld.Updater", out var first);
        if (!first) return 0;
        var log = (string line) => WriteLog(paths.UpdaterLog, line);
        var host = new WindowsUpdateHost(paths, log);
        var applier = new UpdateApplier(paths, host, new SystemClock(), OfficialProject.UpdatePublicKey, log);
        using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(25));
        try
        {
            if (args.Contains("--recover-update"))
            {
                var recovered = applier.RecoverAsync(cts.Token).GetAwaiter().GetResult();
                return recovered is null or { Outcome: UpdateResult.Applied or UpdateResult.RolledBack or UpdateResult.Rejected } ? 0 : 2;
            }
            // O plano só é aceito no caminho oficial: o atualizador nunca lê instruções de um arquivo qualquer.
            var index = Array.IndexOf(args, "--apply-update");
            var planPath = index >= 0 && index + 1 < args.Length ? Path.GetFullPath(args[index + 1]) : "";
            if (!string.Equals(planPath, Path.GetFullPath(paths.UpdatePlan), StringComparison.OrdinalIgnoreCase)) { log("plano fora do caminho oficial: recusado"); return 3; }
            var plan = UpdateApplier.ReadPlan(planPath);
            if (plan is null) { log("plano ilegível"); return 3; }
            var result = applier.RunAsync(plan, cts.Token).GetAwaiter().GetResult();
            return result.Outcome == UpdateResult.Applied ? 0 : 1;
        }
        catch (Exception e) { log("atualizador: " + e.GetType().Name + " " + e.Message); return 4; }
    }

    static bool IsUiOpen()
    {
        if (!Mutex.TryOpenExisting(@"Local\UnionWorld.Ui", out var ui)) return false;
        ui.Dispose();
        return true;
    }

    static void NotifyUpdate(TrayHost tray, SettingsCache settings, UpdateState state)
    {
        if (!settings.Current.Notifications) return;
        switch (state.Phase)
        {
            case UpdatePhase.WaitingConfirmation: tray.Notify("Atualização pronta", $"A versão {state.Target} do Union World foi baixada. Clique em “Instalar atualização” no menu da bandeja."); break;
            case UpdatePhase.Available: tray.Notify("Atualização disponível", $"A versão {state.Target} está disponível. Abra o Union World para atualizar."); break;
            case UpdatePhase.Installing: tray.Notify("Atualizando o Union World", $"Instalando a versão {state.Target}. O aplicativo reinicia sozinho."); break;
            case UpdatePhase.ElevationRequired: tray.Notify("Atualização não disponível", state.Message ?? "Esta instalação não pode ser atualizada automaticamente."); break;
        }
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

    /// <summary>Relê as preferências só quando o arquivo muda (sem leitura de disco a cada ciclo).</summary>
    sealed class SettingsCache(string path)
    {
        DateTime stamp = DateTime.MinValue; UserSettings value = UserSettings.Default;
        public UserSettings Current
        {
            get
            {
                var write = File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue;
                if (write != stamp) { stamp = write; value = UserSettings.Load(path); }
                return value;
            }
        }
    }
}
