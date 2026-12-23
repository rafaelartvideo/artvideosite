using System.Reflection;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Windows;

namespace UnionWorld.Agent;

/// <summary>
/// Agente em segundo plano na sessão interativa do usuário. Não tem interface: a Desktop UI vincula o computador e lê
/// o status gravado em status.json. Uma instância por usuário do Windows.
/// </summary>
static class Program
{
    static async Task<int> Main()
    {
        using var mutex = new Mutex(true, @"Local\UnionWorld.Agent", out var first);
        if (!first) return 0;
        var paths = new AppPaths();
        paths.Ensure();
        var version = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "0.1.0";
        var log = (string line) => { try { File.AppendAllText(paths.Log, $"{DateTimeOffset.Now:O} {line}{Environment.NewLine}"); } catch (IOException) { } };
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

        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
        using var store = new SqlitePendingStore(paths.Queue);
        var runtime = new AgentRuntime(new SupabaseDeviceApi(http, credentials, new SystemClock()), new WindowsHostProbe(), store, new SystemClock(), version, publish, log);
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) => cts.Cancel();
        await runtime.RunAsync(cts.Token).ConfigureAwait(false);
        if (runtime.Revoked)
        {
            secrets.Delete(); // computador desvinculado: descarta a identidade local
            log("computador revogado no CRM; credenciais removidas");
        }
        return 0;
    }
}
