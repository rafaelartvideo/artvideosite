using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Health;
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
        var encoders = new VideoEncoderFactory((w, h, fps, kbps) => new Vp8Encoder(w, h, fps, kbps), log);
        var monitor = new HealthMonitor(clock, store, log);
        var control = new ControlChannel(realtime.Client, credentials.WorkstationId, log, monitor, clock);
        var userName = Environment.UserName;
        var health = new HealthReporter(api, monitor, store, clock, control, () => LogRedactor.Tail(paths.Log, 200, userName), log);
        var support = new SupportServices(new RemoteInput(), new WindowsClipboard(), new WindowsFiles(tray.Marshal, tray.Notify), new WinFormsConsentPrompt(tray.Marshal));
        var live = new LiveSessionManager(api, realtime.Client, screen, indicator, new SipSorceryPeerFactory(), log, encoders, support);
        live.StatusChanged += s => tray.SetLive(s.Active, s.Viewer, s.Mode == "support");
        // Encerramento pelo próprio usuário: botão do aviso ou menu da bandeja (e a tela inicial do aplicativo).
        indicator.EndRequested += () => live.Stop("local_user");
        tray.EndLiveRequested += () => live.Stop("local_user");
        updates = new UpdateService(updateHttp, OfficialProject.ManifestUrl, OfficialProject.UpdatePublicKey, paths,
            new WindowsUpdateStarter(paths, () => cts.Cancel(), log), clock, version, OfficialProject.InstallId(paths), log);
        updates.StateChanged += state => { tray.SetInstallPending(state.Phase == UpdatePhase.WaitingConfirmation, state.Target); NotifyUpdate(tray, settingsCache, state); };
        var services = new ScreenServices
        {
            Live = live, Screen = screen, Telemetry = telemetry.Read,
            // Só o que foi realmente verificado neste computador.
            Capabilities = () =>
            {
                var list = new List<string> { "remote", "notices", "fps60" };
                if (encoders.Support.H264) list.Add("h264");
                if (encoders.Support.H264Hardware) list.Add("h264_hw");
                return list;
            },
            Capture = new CaptureScheduler(api, screen, clock, log),
            Update = updates,
            UiOpen = IsUiOpen,
            LocalUpdateMode = () => settingsCache.Current.LocalUpdateMode,
        };
        var runtime = new AgentRuntime(api, new WindowsHostProbe(), store, clock, version, status => { publish(status); tray.SetStatus(status); }, log, services, health);

        var printWorker = new UnifiedPrintWorker(new SupabaseDeviceApi(http, credentials, clock), paths, log, monitor);
        control.LiveRequested += id => live.Start(id);
        control.LiveEnded += id => live.Stop("server_end", id);
        control.PrintRequested += printWorker.Wake;
        // Conexão de volta: sincroniza e busca trabalhos de impressão já, sem esperar o intervalo.
        realtime.Client.ConnectionChanged += connected => { if (connected) { runtime.Nudge(); printWorker.Wake(); } };
        realtime.Client.Start();

        // Suspensão, hibernação e troca de sessão encerram a transmissão: nada continua sendo capturado com o computador dormindo.
        PowerModeChangedEventHandler onPower = (_, e) => { if (e.Mode == PowerModes.Suspend) live.Stop("suspend"); };
        SessionSwitchEventHandler onSession = (_, e) => { if (e.Reason is SessionSwitchReason.SessionLock or SessionSwitchReason.ConsoleDisconnect) screen.Release(); if (e.Reason is SessionSwitchReason.SessionLogoff or SessionSwitchReason.RemoteDisconnect or SessionSwitchReason.ConsoleDisconnect) live.Stop("session_switch"); };
        SystemEvents.PowerModeChanged += onPower; SystemEvents.SessionSwitch += onSession;

        var printTask = Task.Run(() => printWorker.RunAsync(cts.Token));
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
        try { Task.WhenAll(work, printTask).Wait(TimeSpan.FromSeconds(10)); } catch (AggregateException) { }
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
            result["capture_backend"] = first is null ? "nenhum" : capture.Backend;
            if (first is null) { result["error"] = "Nenhum quadro capturado (sessão bloqueada, sem monitor ou sem permissão)."; }
            else
            {
                result["width"] = first.Width; result["height"] = first.Height;
                var factory = new VideoEncoderFactory((w, h, fps, kbps) => new Vp8Encoder(w, h, fps, kbps));
                result["h264"] = factory.Support.H264; result["h264_hardware"] = factory.Support.H264Hardware;
                // VP8 é obrigatório (é a reserva de todos); H.264 é medido quando o computador oferece.
                var (count, bytes, ms) = Measure(capture, factory, "vp8");
                result["encoder"] = "vp8"; result["encoded_frames"] = count; result["encoded_bytes"] = bytes; result["avg_capture_encode_ms"] = ms;
                ok = count > 0;
                if (factory.Support.H264)
                {
                    var h264 = Measure(capture, factory, "h264");
                    result["h264_frames"] = h264.Count; result["h264_avg_capture_encode_ms"] = h264.Ms;
                    ok &= h264.Count > 0;
                }
            }
        }
        catch (Exception e) { result["error"] = e.GetType().Name + ": " + e.Message; }
        try { result["mechanisms"] = MeasureMechanisms(); }
        catch (Exception e) { result["mechanisms_error"] = e.GetType().Name + ": " + e.Message; }
        result["ok"] = ok;
        try { File.WriteAllText(Path.Combine(paths.Root, "self-test.json"), result.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true })); } catch (IOException) { }
        return ok ? 0 : 1;
    }

    /// <summary>
    /// Custo local de cada mecanismo de captura no monitor principal, em 720p, 1080p e na resolução nativa: ms por quadro quando há imagem a
    /// converter e quando a tela está igual. Serve para comparar computadores (inclusive Windows 10) sem rede. "used" é o mecanismo que de
    /// fato entregou: quando o pedido falha, o agente usa o próximo.
    /// </summary>
    static System.Text.Json.Nodes.JsonArray MeasureMechanisms()
    {
        var list = new System.Text.Json.Nodes.JsonArray();
        foreach (var mechanism in new[] { CaptureMechanisms.Wgc, CaptureMechanisms.Dxgi, CaptureMechanisms.Gdi })
            foreach (var width in new[] { 1280, 1920, 0 })
            {
                using var capture = new ScreenCaptureService();
                capture.Prefer(mechanism);
                var frame = new VideoFrame(FrameLayout.Nv12);
                var entry = new System.Text.Json.Nodes.JsonObject { ["requested"] = mechanism, ["max_width"] = width };
                list.Add(entry);
                var clock = System.Diagnostics.Stopwatch.StartNew();
                if (!capture.CaptureInto(0, width, frame, out _)) { entry["ok"] = false; continue; }
                entry["ok"] = true; entry["used"] = capture.Backend; entry["system_border"] = capture.SystemBorder;
                entry["first_frame_ms"] = clock.ElapsedMilliseconds; entry["width"] = frame.Width; entry["height"] = frame.Height;
                double Average(bool convert)
                {
                    var total = 0.0;
                    for (var i = 0; i < 30; i++)
                    {
                        if (convert) frame.Content = default;
                        var start = System.Diagnostics.Stopwatch.GetTimestamp();
                        capture.CaptureInto(0, width, frame, out _);
                        total += System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                        Thread.Sleep(16);
                    }
                    return Math.Round(total / 30, 2);
                }
                entry["convert_ms"] = Average(true); entry["unchanged_ms"] = Average(false);
            }
        return list;
    }

    /// <summary>Captura e codifica 20 quadros da tela em 1280 de largura com o codec pedido.</summary>
    static (int Count, long Bytes, double? Ms) Measure(ScreenCaptureService capture, VideoEncoderFactory factory, string codec)
    {
        var count = 0; long bytes = 0; double? ms = null;
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                var frame = new VideoFrame(factory.LayoutFor(codec));
                if (!capture.CaptureInto(0, 1280, frame, out _)) return;
                using var encoder = factory.Create(codec, true, frame.Width, frame.Height, 30, 3000);
                var clock = System.Diagnostics.Stopwatch.StartNew();
                for (var i = 0; i < 20; i++)
                {
                    if (!capture.CaptureInto(0, 1280, frame, out _)) continue;
                    var data = encoder.Encode(frame, 3000, 30, i == 0);
                    if (data.Length > 0) { bytes += data.Length; count++; }
                }
                if (count > 0) ms = Math.Round(clock.Elapsed.TotalMilliseconds / count, 1);
            }
            catch (Exception e) { failure = e; }
        });
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start(); thread.Join(TimeSpan.FromSeconds(60));
        if (failure is not null) throw new InvalidOperationException($"{codec}: {failure.Message}", failure);
        return (count, bytes, ms);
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

