using System.Net.Http.Json;
using System.Text.Json;

namespace UnionWorld.Agent.Core;

/// <summary>Inicia o instalador silencioso e encerra o agente para ele poder substituir os arquivos.</summary>
public interface IInstallerLauncher
{
    void LaunchSilentAndExit(string installerPath);
}

public sealed record UpdateMarker(string From, string To, DateTimeOffset At, int Attempts);

public enum UpdateOutcome { None, NotNeeded, Blocked, Failed, Launching }

/// <summary>
/// Atualização do aplicativo: consulta o manifesto do canal Windows, exige assinatura válida, baixa, confere tamanho e SHA-256 e
/// só então chama o instalador (por usuário, sem privilégio elevado). Nunca instala versão menor ou igual, nem executa
/// arquivo cuja assinatura não confira. Mantém configurações e vínculo (ficam em %LOCALAPPDATA%, fora da pasta do programa).
/// </summary>
public sealed class UpdateService
{
    readonly HttpClient http;
    readonly string manifestUrl;
    readonly string publicKey;
    readonly string workDir;
    readonly string markerPath;
    readonly IInstallerLauncher launcher;
    readonly IClock clock;
    readonly Action<string> log;
    DateTimeOffset nextCheck = DateTimeOffset.MinValue;

    public static readonly TimeSpan CheckEvery = TimeSpan.FromHours(6);
    public string? LastMessage { get; private set; }
    public string? AvailableVersion { get; private set; }

    public UpdateService(HttpClient http, string manifestUrl, string publicKey, string workDir, IInstallerLauncher launcher, IClock clock, Action<string>? log = null)
    {
        this.http = http; this.manifestUrl = manifestUrl; this.publicKey = publicKey; this.workDir = workDir; this.launcher = launcher; this.clock = clock; this.log = log ?? (_ => { });
        markerPath = Path.Combine(workDir, "update-marker.json");
    }

    /// <summary>Resolve o resultado de uma tentativa anterior: versão nova em execução = aplicada; senão falhou. Chamar ao iniciar.</summary>
    public (string Type, string Note)? ResolvePreviousAttempt(string runningVersion)
    {
        try
        {
            if (!File.Exists(markerPath)) return null;
            var marker = JsonSerializer.Deserialize<UpdateMarker>(File.ReadAllText(markerPath));
            if (marker is null) { File.Delete(markerPath); return null; }
            if (Version.TryParse(runningVersion, out var running) && Version.TryParse(marker.To, out var target) && running >= target)
            {
                File.Delete(markerPath);
                return ("update_applied", $"{marker.From} -> {runningVersion}");
            }
            if (clock.Now - marker.At > TimeSpan.FromMinutes(10))
            {
                // O instalador não trocou a versão: mantém o marcador (contador de tentativas) e registra a falha.
                File.WriteAllText(markerPath, JsonSerializer.Serialize(marker with { At = clock.Now }));
                return ("update_failed", $"versão {marker.To} não foi aplicada");
            }
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { log("marcador de atualização: " + e.Message); }
        return null;
    }

    UpdateMarker? ReadMarker()
    {
        try { return File.Exists(markerPath) ? JsonSerializer.Deserialize<UpdateMarker>(File.ReadAllText(markerPath)) : null; }
        catch (Exception e) when (e is IOException or JsonException) { return null; }
    }

    public async Task<UpdateManifest?> FetchManifestAsync(CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, manifestUrl);
        using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Manifesto indisponível (HTTP {(int)response.StatusCode}).");
        var text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (text.Length > 8192) return null;
        var manifest = UpdateManifest.Parse(text);
        return manifest is not null && manifest.IsAuthentic(publicKey) ? manifest : null;
    }

    /// <param name="busy">Há transmissão de tela em andamento: a instalação espera.</param>
    public async Task<UpdateOutcome> TickAsync(string currentVersion, bool auto, string? pinnedVersion, bool requested, bool busy, CancellationToken ct)
    {
        var now = clock.Now;
        if (!requested && (now < nextCheck || !auto)) return UpdateOutcome.None;
        if (busy) { LastMessage = "Atualização aguardando o fim da transmissão."; return UpdateOutcome.Blocked; }
        nextCheck = now + CheckEvery;
        try
        {
            var manifest = await FetchManifestAsync(ct).ConfigureAwait(false);
            if (manifest is null) { LastMessage = "Manifesto de atualização inválido ou sem assinatura confiável: ignorado."; log(LastMessage); return UpdateOutcome.Failed; }
            AvailableVersion = manifest.IsNewerThan(currentVersion) ? manifest.Version : null;
            if (!manifest.IsNewerThan(currentVersion)) { LastMessage = "Aplicativo atualizado."; return UpdateOutcome.NotNeeded; }
            if (pinnedVersion is not null && pinnedVersion != manifest.Version) { LastMessage = $"Versão {manifest.Version} disponível, mas a empresa fixou a {pinnedVersion}."; return UpdateOutcome.Blocked; }
            var marker = ReadMarker();
            var attempts = marker is not null && marker.To == manifest.Version ? marker.Attempts : 0;
            if (attempts >= 3 && !requested) { LastMessage = $"Atualização para {manifest.Version} falhou 3 vezes; aguardando nova solicitação."; return UpdateOutcome.Blocked; }

            Directory.CreateDirectory(workDir);
            var file = Path.Combine(workDir, $"UnionWorld-Windows-Setup-{manifest.Version}.exe");
            if (!manifest.Verify(file))
            {
                var part = file + ".part";
                using (var response = await http.GetAsync(manifest.Url, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false))
                {
                    if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Download indisponível (HTTP {(int)response.StatusCode}).");
                    await using var source = await response.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
                    await using var target = File.Create(part);
                    var buffer = new byte[81920]; long total = 0; int read;
                    while ((read = await source.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
                    {
                        total += read;
                        if (total > manifest.Size) throw new InvalidDataException("O arquivo é maior que o declarado.");
                        await target.WriteAsync(buffer.AsMemory(0, read), ct).ConfigureAwait(false);
                    }
                }
                if (!manifest.Verify(part)) { File.Delete(part); LastMessage = "O arquivo baixado não confere com o manifesto assinado: descartado."; log(LastMessage); return UpdateOutcome.Failed; }
                File.Move(part, file, true);
            }
            File.WriteAllText(markerPath, JsonSerializer.Serialize(new UpdateMarker(currentVersion, manifest.Version, now, attempts + 1)));
            LastMessage = $"Instalando a versão {manifest.Version}…";
            launcher.LaunchSilentAndExit(file);
            return UpdateOutcome.Launching;
        }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidDataException or JsonException or TaskCanceledException)
        {
            if (ct.IsCancellationRequested) throw;
            LastMessage = "Não foi possível verificar atualizações agora."; log("update: " + e.Message);
            nextCheck = now + TimeSpan.FromMinutes(30);
            return UpdateOutcome.Failed;
        }
    }
}
