using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace UnionWorld.Agent.Core.Update;

public sealed class UpdateDownloadException(string message, bool permanent = false) : Exception(message)
{
    /// <summary>Permanente: o arquivo não é confiável (não confere com o manifesto) e a tentativa não deve ser repetida às cegas.</summary>
    public bool Permanent { get; } = permanent;
}

/// <summary>
/// Download do instalador com retomada (HTTP Range), progresso, conferência de espaço em disco, origem e integridade.
/// O arquivo parcial só é reaproveitado se pertencer ao mesmo manifesto (mesmo SHA-256); ao terminar, tamanho e SHA-256 precisam bater.
/// </summary>
public sealed class UpdateDownloader(HttpClient http, string workDir, Func<string, long>? freeSpace = null)
{
    readonly Func<string, long> freeSpace = freeSpace ?? (path => new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path))!).AvailableFreeSpace);
    public const long DiskReserve = 300L * 1024 * 1024;

    public string FileFor(UpdateManifest manifest) => Path.Combine(workDir, $"UnionWorld-Windows-Setup-{manifest.Version}.exe");

    /// <returns>Caminho do instalador conferido.</returns>
    public async Task<string> DownloadAsync(UpdateManifest manifest, IProgress<(long Done, long Total)>? progress, CancellationToken ct)
    {
        Directory.CreateDirectory(workDir);
        var file = FileFor(manifest); var part = file + ".part"; var meta = part + ".meta";
        if (File.Exists(file) && manifest.Verify(file)) { progress?.Report((manifest.Size, manifest.Size)); return file; }
        if (File.Exists(file)) File.Delete(file);

        // O parcial só vale para o mesmo pacote; qualquer divergência recomeça do zero.
        var key = manifest.Sha256.ToLowerInvariant();
        long have = 0;
        if (File.Exists(part))
        {
            var sameManifest = File.Exists(meta) && File.ReadAllText(meta).Trim() == key;
            have = sameManifest ? new FileInfo(part).Length : 0;
            if (!sameManifest || have >= manifest.Size) { File.Delete(part); have = 0; }
        }
        File.WriteAllText(meta, key);

        var need = manifest.Size - have + DiskReserve;
        if (freeSpace(workDir) < need)
            throw new UpdateDownloadException($"Espaço em disco insuficiente: libere pelo menos {(need + 1024 * 1024 - 1) / (1024 * 1024)} MB.");

        using var request = new HttpRequestMessage(HttpMethod.Get, manifest.Url);
        if (have > 0) request.Headers.Range = new RangeHeaderValue(have, null);
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable) { File.Delete(part); throw new HttpRequestException("Download retomado recusado; recomeçando na próxima tentativa."); }
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Download indisponível (HTTP {(int)response.StatusCode}).");
        if (!UpdateManifest.IsTrustedDownloadHost(response.RequestMessage?.RequestUri ?? new Uri(manifest.Url)))
            throw new UpdateDownloadException("O pacote foi redirecionado para uma origem não autorizada.", permanent: true);
        var resumed = response.StatusCode == HttpStatusCode.PartialContent && response.Content.Headers.ContentRange?.From == have;
        if (!resumed && have > 0) { have = 0; File.Delete(part); }

        await using (var source = await response.Content.ReadAsStreamAsync(ct).ConfigureAwait(false))
        await using (var target = new FileStream(part, resumed ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.Read))
        {
            var buffer = new byte[128 * 1024]; long total = have; int read; var lastReport = Environment.TickCount64;
            while ((read = await source.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
            {
                total += read;
                if (total > manifest.Size) { target.Close(); File.Delete(part); throw new UpdateDownloadException("O arquivo é maior que o declarado no manifesto.", permanent: true); }
                await target.WriteAsync(buffer.AsMemory(0, read), ct).ConfigureAwait(false);
                if (Environment.TickCount64 - lastReport >= 250) { lastReport = Environment.TickCount64; progress?.Report((total, manifest.Size)); }
            }
        }
        if (new FileInfo(part).Length < manifest.Size) throw new HttpRequestException("Download incompleto; será retomado.");
        if (!manifest.Verify(part)) { File.Delete(part); File.Delete(meta); throw new UpdateDownloadException("O arquivo baixado não confere com o manifesto assinado e foi descartado.", permanent: true); }
        File.Move(part, file, true); File.Delete(meta);
        progress?.Report((manifest.Size, manifest.Size));
        return file;
    }

    /// <summary>Verificação independente do que já está em disco (usada antes de instalar).</summary>
    public static bool Intact(UpdateManifest manifest, string file) => File.Exists(file) && manifest.Verify(file);

    public static string Sha256Of(string path) { using var s = File.OpenRead(path); return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant(); }
}
