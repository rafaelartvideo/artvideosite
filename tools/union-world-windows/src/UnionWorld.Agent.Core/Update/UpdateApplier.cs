using System.Text.Json;

namespace UnionWorld.Agent.Core.Update;

/// <summary>O que o atualizador independente precisa para trocar o programa: nada além de caminhos, versões e o manifesto assinado.</summary>
public sealed record UpdatePlan(string From, string To, string InstallerPath, string ManifestJson, int AgentPid, DateTimeOffset CreatedAt);

public enum UpdatePhaseMark { Closing, BackedUp, Installing, Installed, Verifying }

/// <summary>Diário gravado antes de cada etapa destrutiva: se o computador reiniciar no meio, a recuperação sabe onde parou.</summary>
public sealed record UpdateJournal(string From, string To, UpdatePhaseMark Phase, string BackupDir, string? PreviousDisplayVersion, DateTimeOffset At);

public sealed record UpdateResult(string From, string To, string Outcome, string? Reason, DateTimeOffset At)
{
    public const string Applied = "applied";
    public const string RolledBack = "rolled_back";
    public const string Rejected = "rejected";
    public const string RollbackFailed = "rollback_failed";
}

/// <summary>Tudo o que o atualizador faz no sistema operacional. Os testes usam uma implementação falsa; o Windows usa a real.</summary>
public interface IUpdateHost
{
    /// <summary>Espera o processo sair; devolve falso se ainda estiver em execução depois do prazo.</summary>
    Task<bool> WaitProcessExitAsync(int pid, TimeSpan timeout, CancellationToken ct);
    bool IsStillAlive(int pid);
    /// <summary>Fecha o aplicativo (educadamente e, depois do prazo, à força) para liberar os arquivos.</summary>
    void CloseApplications(TimeSpan grace);
    Task<int> RunInstallerAsync(string installerPath, TimeSpan timeout, CancellationToken ct);
    void StartAgent(string agentExe);
    string? InstalledVersion(string appDir);
    Task<bool> WaitHealthyAsync(string expectedVersion, DateTimeOffset since, TimeSpan timeout, CancellationToken ct);
    bool VerifyAuthenticode(string path);
    string? GetDisplayVersion();
    void SetDisplayVersion(string version);
    void RegisterRecovery(string updaterExe);
    void ClearRecovery();
    long FreeSpace(string path);
}

/// <summary>
/// Atualizador independente. Roda em outro processo (cópia do executável fora da pasta do programa), por isso consegue substituir
/// arquivos que o aplicativo mantém em uso. Passos: confere de novo assinatura, tamanho e SHA-256; fecha o aplicativo; faz cópia
/// da versão atual; instala; confere a versão; inicia e espera o aplicativo ficar saudável. Qualquer falha restaura a cópia.
/// Login, vínculo, identidade da estação e preferências ficam fora da pasta do programa e nunca são tocados.
/// </summary>
public sealed class UpdateApplier(AppPaths paths, IUpdateHost host, IClock clock, string publicKey, Action<string>? log = null)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    readonly Action<string> log = log ?? (_ => { });
    public TimeSpan InstallTimeout { get; init; } = TimeSpan.FromMinutes(10);
    public TimeSpan HealthTimeout { get; init; } = TimeSpan.FromSeconds(90);
    public TimeSpan CloseGrace { get; init; } = TimeSpan.FromSeconds(12);
    public TimeSpan AgentExitTimeout { get; init; } = TimeSpan.FromSeconds(40);
    public long BackupMargin { get; init; } = 200L * 1024 * 1024;

    string AgentExe => Path.Combine(paths.AppDir, "UnionWorld-Agent.exe");

    public static UpdatePlan? ReadPlan(string path)
    {
        try { return JsonSerializer.Deserialize<UpdatePlan>(File.ReadAllText(path), Json); }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { return null; }
    }

    public static void WritePlan(string path, UpdatePlan plan) => AtomicWrite(path, JsonSerializer.Serialize(plan, Json));

    public static UpdateResult? ReadResult(string path)
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<UpdateResult>(File.ReadAllText(path), Json) : null; }
        catch (Exception e) when (e is IOException or JsonException) { return null; }
    }

    static void AtomicWrite(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try { File.WriteAllText(temp, text); File.Move(temp, path, true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    void Mark(UpdateJournal journal) => AtomicWrite(paths.UpdateJournal, JsonSerializer.Serialize(journal, Json));

    UpdateResult Finish(UpdateResult result)
    {
        AtomicWrite(paths.UpdateResult, JsonSerializer.Serialize(result, Json));
        log($"resultado: {result.Outcome} {result.From}->{result.To} {result.Reason}");
        return result;
    }

    /// <summary>Valida o plano sem alterar nada. Devolve o motivo da recusa ou nulo se estiver tudo certo.</summary>
    public string? Validate(UpdatePlan plan, out UpdateManifest? manifest)
    {
        manifest = UpdateManifest.Parse(plan.ManifestJson);
        if (manifest is null) return "manifesto inválido";
        if (!manifest.IsAuthentic(publicKey)) return "assinatura do manifesto inválida";
        if (manifest.Version != plan.To) return "versão do plano diferente da assinada";
        if (manifest.IsBlocked) return "versão bloqueada";
        if (!manifest.IsNewerThan(plan.From)) return "não é uma versão mais nova";
        if (!manifest.CanUpgradeFrom(plan.From)) return "a versão instalada é anterior à mínima exigida";
        var installed = host.InstalledVersion(paths.AppDir);
        if (installed is not null && Version.TryParse(installed, out var now) && Version.TryParse(manifest.Version, out var next) && next <= now) return "a versão instalada já é igual ou superior";
        var full = Path.GetFullPath(plan.InstallerPath);
        if (!full.StartsWith(Path.GetFullPath(paths.Updates) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return "instalador fora da pasta de atualizações";
        if (!manifest.Verify(full)) return "tamanho ou SHA-256 do instalador não confere com o manifesto";
        if (manifest.RequireAuthenticode && !host.VerifyAuthenticode(full)) return "assinatura Authenticode exigida e ausente ou inválida";
        return null;
    }

    public async Task<UpdateResult> RunAsync(UpdatePlan plan, CancellationToken ct)
    {
        var rejection = Validate(plan, out _);
        if (rejection is not null)
        {
            // Nada foi tocado: o aplicativo continua exatamente como estava.
            if (plan.AgentPid > 0 && !host.IsStillAlive(plan.AgentPid)) host.StartAgent(AgentExe);
            return Finish(new UpdateResult(plan.From, plan.To, UpdateResult.Rejected, rejection, clock.Now));
        }

        var backup = Path.Combine(paths.Rollback, plan.From);
        var previousDisplay = host.GetDisplayVersion();
        try
        {
            var needed = DirectorySize(paths.AppDir) + BackupMargin;
            if (host.FreeSpace(paths.Root) < needed) return Finish(new UpdateResult(plan.From, plan.To, UpdateResult.Rejected, "sem espaço em disco para a cópia de segurança", clock.Now));

            Mark(new UpdateJournal(plan.From, plan.To, UpdatePhaseMark.Closing, backup, previousDisplay, clock.Now));
            if (plan.AgentPid > 0 && !await host.WaitProcessExitAsync(plan.AgentPid, AgentExitTimeout, ct).ConfigureAwait(false))
                return Abort(plan, "o aplicativo não encerrou a tempo");
            host.CloseApplications(CloseGrace);

            if (Directory.Exists(paths.Rollback)) DeleteDirectory(paths.Rollback);
            CopyDirectory(paths.AppDir, backup);
            Mark(new UpdateJournal(plan.From, plan.To, UpdatePhaseMark.BackedUp, backup, previousDisplay, clock.Now));
            host.RegisterRecovery(paths.UpdaterExe);

            Mark(new UpdateJournal(plan.From, plan.To, UpdatePhaseMark.Installing, backup, previousDisplay, clock.Now));
            var exit = await host.RunInstallerAsync(plan.InstallerPath, InstallTimeout, ct).ConfigureAwait(false);
            if (exit != 0) return await RollbackAsync(plan, backup, previousDisplay, $"o instalador retornou {exit}", ct).ConfigureAwait(false);
            Mark(new UpdateJournal(plan.From, plan.To, UpdatePhaseMark.Installed, backup, previousDisplay, clock.Now));

            var installed = host.InstalledVersion(paths.AppDir);
            if (installed != plan.To) return await RollbackAsync(plan, backup, previousDisplay, $"versão instalada inesperada ({installed ?? "nenhuma"})", ct).ConfigureAwait(false);

            Mark(new UpdateJournal(plan.From, plan.To, UpdatePhaseMark.Verifying, backup, previousDisplay, clock.Now));
            var launched = clock.Now;
            host.StartAgent(AgentExe);
            if (!await host.WaitHealthyAsync(plan.To, launched, HealthTimeout, ct).ConfigureAwait(false))
                return await RollbackAsync(plan, backup, previousDisplay, "a nova versão não ficou saudável", ct).ConfigureAwait(false);

            host.ClearRecovery();
            DeleteFile(paths.UpdateJournal); DeleteFile(paths.UpdatePlan);
            CleanInstallers();
            return Finish(new UpdateResult(plan.From, plan.To, UpdateResult.Applied, null, clock.Now));
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            log("falha: " + e.GetType().Name + " " + e.Message);
            return await RollbackAsync(plan, backup, previousDisplay, "falha inesperada: " + e.GetType().Name, ct).ConfigureAwait(false);
        }
    }

    UpdateResult Abort(UpdatePlan plan, string reason)
    {
        DeleteFile(paths.UpdateJournal);
        if (!host.IsStillAlive(plan.AgentPid)) host.StartAgent(AgentExe);
        return Finish(new UpdateResult(plan.From, plan.To, UpdateResult.Rejected, reason, clock.Now));
    }

    async Task<UpdateResult> RollbackAsync(UpdatePlan plan, string backup, string? previousDisplay, string reason, CancellationToken ct)
    {
        log("rollback: " + reason);
        try
        {
            host.CloseApplications(TimeSpan.FromSeconds(3));
            if (!Directory.Exists(backup)) throw new IOException("cópia de segurança ausente");
            RestoreDirectory(backup, paths.AppDir);
            if (host.InstalledVersion(paths.AppDir) != plan.From) throw new IOException("a versão restaurada não confere");
            if (previousDisplay is not null) host.SetDisplayVersion(previousDisplay);
            host.StartAgent(AgentExe);
            await host.WaitHealthyAsync(plan.From, clock.Now, TimeSpan.FromSeconds(45), ct).ConfigureAwait(false);
            host.ClearRecovery();
            DeleteFile(paths.UpdateJournal); DeleteFile(paths.UpdatePlan);
            return Finish(new UpdateResult(plan.From, plan.To, UpdateResult.RolledBack, reason, clock.Now));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Mantém o diário e a cópia: a recuperação na próxima entrada do usuário tenta de novo.
            return Finish(new UpdateResult(plan.From, plan.To, UpdateResult.RollbackFailed, reason + "; restauração: " + e.Message, clock.Now));
        }
    }

    /// <summary>Recuperação depois de reinício ou queda no meio de uma atualização. Idempotente.</summary>
    public async Task<UpdateResult?> RecoverAsync(CancellationToken ct)
    {
        UpdateJournal? journal;
        try { journal = File.Exists(paths.UpdateJournal) ? JsonSerializer.Deserialize<UpdateJournal>(File.ReadAllText(paths.UpdateJournal), Json) : null; }
        catch (Exception e) when (e is IOException or JsonException) { journal = null; }
        if (journal is null) { host.ClearRecovery(); return null; }
        var plan = new UpdatePlan(journal.From, journal.To, "", "", 0, journal.At);
        log($"recuperação: fase {journal.Phase}");
        if (journal.Phase == UpdatePhaseMark.Closing)
        {
            DeleteFile(paths.UpdateJournal); host.ClearRecovery(); host.StartAgent(AgentExe);
            return Finish(new UpdateResult(journal.From, journal.To, UpdateResult.Rejected, "interrompida antes de alterar arquivos", clock.Now));
        }
        if (journal.Phase is UpdatePhaseMark.Installed or UpdatePhaseMark.Verifying && host.InstalledVersion(paths.AppDir) == journal.To)
        {
            var launched = clock.Now;
            host.StartAgent(AgentExe);
            if (await host.WaitHealthyAsync(journal.To, launched, HealthTimeout, ct).ConfigureAwait(false))
            {
                host.ClearRecovery(); DeleteFile(paths.UpdateJournal); DeleteFile(paths.UpdatePlan);
                return Finish(new UpdateResult(journal.From, journal.To, UpdateResult.Applied, "concluída na recuperação", clock.Now));
            }
        }
        return await RollbackAsync(plan, journal.BackupDir, journal.PreviousDisplayVersion, "interrompida; versão anterior restaurada", ct).ConfigureAwait(false);
    }

    /// <summary>Depois de uma atualização concluída os instaladores baixados não servem mais.</summary>
    void CleanInstallers()
    {
        try { foreach (var file in Directory.EnumerateFiles(paths.Updates, "UnionWorld-Windows-Setup-*")) DeleteFile(file); }
        catch (IOException) { }
    }

    static long DirectorySize(string dir) =>
        Directory.Exists(dir) ? new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) : 0;

    static void DeleteFile(string path) { try { if (File.Exists(path)) File.Delete(path); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { } }

    static void DeleteDirectory(string dir)
    {
        for (var attempt = 0; ; attempt++)
        {
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException && attempt < 5) { Thread.Sleep(400); }
        }
    }

    static void CopyDirectory(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var dir in Directory.EnumerateDirectories(source, "*", SearchOption.AllDirectories)) Directory.CreateDirectory(Path.Combine(target, Path.GetRelativePath(source, dir)));
        foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories)) CopyWithRetry(file, Path.Combine(target, Path.GetRelativePath(source, file)));
    }

    static void CopyWithRetry(string from, string to)
    {
        for (var attempt = 0; ; attempt++)
        {
            try { File.Copy(from, to, true); return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException && attempt < 5) { Thread.Sleep(400); }
        }
    }

    /// <summary>Espelha a cópia de segurança sobre a pasta do programa: o que a versão nova criou e a antiga não tinha é removido.</summary>
    static void RestoreDirectory(string backup, string appDir)
    {
        if (Directory.Exists(appDir))
        {
            foreach (var file in Directory.EnumerateFiles(appDir, "*", SearchOption.AllDirectories))
            {
                var relative = Path.GetRelativePath(appDir, file);
                if (!File.Exists(Path.Combine(backup, relative))) DeleteFile(file);
            }
        }
        CopyDirectory(backup, appDir);
    }
}
