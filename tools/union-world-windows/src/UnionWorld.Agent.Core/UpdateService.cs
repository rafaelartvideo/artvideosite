using System.Security.Cryptography;
using System.Text.Json;
using UnionWorld.Agent.Core.Update;

namespace UnionWorld.Agent.Core;

/// <summary>Inicia o atualizador independente (outro processo) e providencia que o agente saia para liberar os arquivos.</summary>
public interface IUpdateStarter
{
    /// <summary>Falso quando a pasta do programa exige administrador (instalação por máquina): nunca se contorna o UAC.</summary>
    bool AppDirWritable();
    void StartUpdater(UpdatePlan plan);
    /// <summary>Há um diário de atualização aberto e nenhum atualizador rodando (queda ou reinício no meio da troca).</summary>
    void StartRecovery();
    bool UpdaterRunning();
}

/// <summary>Estado persistente do ciclo: tentativas por versão (anti-laço) e última verificação.</summary>
public sealed record UpdateStore(Dictionary<string, int> Attempts, DateTimeOffset? LastAttemptAt, DateTimeOffset? CheckedAt)
{
    public static UpdateStore Empty => new(new Dictionary<string, int>(), null, null);
}

/// <summary>
/// Ciclo de atualização do aplicativo. Consulta o manifesto assinado do canal da empresa, respeita a política (modo, janela, pausa,
/// distribuição gradual, versão fixada), baixa em segundo plano com progresso e retomada, e só inicia o atualizador independente
/// quando é seguro: sem transmissão em andamento, dentro da janela e sem atrapalhar quem está usando o computador.
/// Nunca instala versão menor ou igual, nem pacote cuja assinatura, tamanho ou SHA-256 não confira.
/// </summary>
public sealed class UpdateService
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    public const int MaxInstallAttempts = 3;
    public static readonly TimeSpan CheckEvery = TimeSpan.FromHours(6);
    public static readonly TimeSpan RetryAfterFailure = TimeSpan.FromHours(1);

    readonly HttpClient http;
    readonly Func<string, string> manifestUrl;
    readonly string publicKey;
    readonly AppPaths paths;
    readonly IUpdateStarter starter;
    readonly IClock clock;
    readonly Action<string> log;
    readonly UpdateDownloader downloader;
    readonly object gate = new();
    readonly Guid installId;
    UpdateState state;
    UpdateManifest? latest;
    string? latestRaw;
    string? readyFile;
    Task? download;
    CancellationTokenSource? downloadCts;
    DateTimeOffset nextCheck = DateTimeOffset.MinValue;
    DateTimeOffset downloadRetryAt = DateTimeOffset.MinValue;
    int downloadFailures;
    bool checkRequested;
    bool userApproved;
    bool launching;
    UpdateStore store;

    public event Action<UpdateState>? StateChanged;
    public UpdateState State { get { lock (gate) return state; } }
    /// <summary>O servidor limpa o pedido do gestor quando o ciclo já o tratou (informado no próximo sincronismo).</summary>
    public bool InstallRequestHandled { get; private set; }
    public bool CheckRequestHandled { get; private set; }
    public string? LastMessage => State.Message;
    public string? AvailableVersion => State.Target;

    public UpdateService(HttpClient http, Func<string, string> manifestUrl, string publicKey, AppPaths paths, IUpdateStarter starter, IClock clock,
        string installedVersion, Guid installId, Action<string>? log = null, Func<string, long>? freeSpace = null)
    {
        this.http = http; this.manifestUrl = manifestUrl; this.publicKey = publicKey; this.paths = paths; this.starter = starter; this.clock = clock; this.log = log ?? (_ => { });
        this.installId = installId;
        downloader = new UpdateDownloader(http, paths.Updates, freeSpace);
        state = UpdateState.Initial(installedVersion);
        store = LoadStore();
    }

    // ---------- comandos do usuário (aplicativo) ----------
    public void RequestCheck() { lock (gate) checkRequested = true; }
    /// <summary>"Atualizar agora" / "Instalar agora" no aplicativo: aprovação explícita do usuário.</summary>
    public void Approve() { lock (gate) { userApproved = true; checkRequested = true; } }

    /// <summary>Posição estável deste computador na distribuição gradual (0 a 99).</summary>
    public static int Bucket(Guid id) => (int)(BitConverter.ToUInt32(SHA256.HashData(id.ToByteArray()), 0) % 100);

    UpdateStore LoadStore()
    {
        try { return File.Exists(paths.UpdateState) ? JsonSerializer.Deserialize<UpdateStore>(File.ReadAllText(paths.UpdateState), Json) ?? UpdateStore.Empty : UpdateStore.Empty; }
        catch (Exception e) when (e is IOException or JsonException) { return UpdateStore.Empty; }
    }

    void SaveStore()
    {
        try
        {
            Directory.CreateDirectory(paths.Root);
            var temp = paths.UpdateState + "." + Guid.NewGuid().ToString("N") + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(store, Json)); File.Move(temp, paths.UpdateState, true);
        }
        catch (IOException) { }
    }

    /// <summary>Resolve o resultado da tentativa anterior (gravado pelo atualizador independente). Chamar ao iniciar.</summary>
    public (string Type, string Note)? ResolvePreviousAttempt(string runningVersion)
    {
        try { if (File.Exists(paths.UpdateJournal) && !starter.UpdaterRunning()) starter.StartRecovery(); }
        catch (Exception e) when (e is IOException or InvalidOperationException) { log("recuperação: " + e.Message); }
        var result = UpdateApplier.ReadResult(paths.UpdateResult);
        if (result is null) return null;
        try { File.Delete(paths.UpdateResult); } catch (IOException) { }
        if (result.Outcome == UpdateResult.Applied)
        {
            store.Attempts.Remove(result.To); SaveStore();
            return ("update_applied", $"{result.From} -> {runningVersion}");
        }
        // A tentativa já foi contada ao iniciar o atualizador (anti-laço); aqui só se registra o momento da falha.
        store = store with { LastAttemptAt = clock.Now }; SaveStore();
        return (result.Outcome == UpdateResult.Rejected ? "update_rejected" : "update_failed", $"{result.To}: {result.Reason}");
    }

    public async Task<UpdateManifest?> FetchManifestAsync(string channel, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, manifestUrl(channel));
        using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"Manifesto indisponível (HTTP {(int)response.StatusCode}).");
        var text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        var manifest = UpdateManifest.Parse(text);
        if (manifest is null || !manifest.IsAuthentic(publicKey) || manifest.Channel != channel) return null;
        latestRaw = text;
        return manifest;
    }

    void Publish(Func<UpdateState, UpdateState> change)
    {
        UpdateState next;
        lock (gate) { next = change(state); state = next; }
        StateChanged?.Invoke(next);
    }

    void Set(UpdatePhase phase, string? message = null, int? progress = null) =>
        Publish(s => s with { Phase = phase, Message = message, Progress = progress ?? (phase is UpdatePhase.UpToDate or UpdatePhase.Idle or UpdatePhase.Checking ? 0 : s.Progress) });

    public async Task<UpdateOutcome> TickAsync(UpdateContext ctx, CancellationToken ct)
    {
        var now = clock.Now;
        if (launching) return UpdateOutcome.Launching;
        bool check, approved;
        lock (gate) { check = checkRequested || ctx.Policy.CheckRequested; approved = userApproved || ctx.Policy.InstallRequested; }
        var mode = UpdateModes.Effective(ctx.Policy.Mode, ctx.LocalMode);
        Publish(s => s with { Mode = mode, Channel = ctx.Policy.Channel, Installed = ctx.Installed });

        // 1) Consultar o manifesto: ao iniciar, a cada 6 horas e quando alguém pede. Falha de rede só adia a próxima consulta.
        if (now >= nextCheck || check || approved)
        {
            Set(UpdatePhase.Checking);
            try
            {
                var manifest = await FetchManifestAsync(ctx.Policy.Channel, ct).ConfigureAwait(false);
                if (manifest is null)
                {
                    Set(UpdatePhase.Failed, "Manifesto de atualização inválido ou sem assinatura confiável: ignorado.");
                    log(State.Message!); nextCheck = now + TimeSpan.FromMinutes(30); HandleRequests(check, approved);
                    return UpdateOutcome.Failed;
                }
                if (latest?.Version != manifest.Version) { CancelDownload(); readyFile = null; }
                latest = manifest; nextCheck = now + CheckEvery + TimeSpan.FromSeconds(Random.Shared.Next(0, 600));
                store = store with { CheckedAt = now }; SaveStore();
                Publish(s => s with { CheckedAt = now });
            }
            catch (Exception e) when (e is HttpRequestException or IOException or JsonException or TaskCanceledException)
            {
                if (ct.IsCancellationRequested) throw;
                log("update: " + e.Message);
                nextCheck = now + TimeSpan.FromMinutes(30);
                if (latest is null) { Set(UpdatePhase.Idle, "Não foi possível verificar atualizações agora."); HandleRequests(check, approved); return UpdateOutcome.Failed; }
            }
            lock (gate) checkRequested = false;
        }
        if (latest is null) return UpdateOutcome.None;
        var m = latest;
        Publish(s => s with { Target = m.IsNewerThan(ctx.Installed) ? m.Version : null, Notes = m.Notes ?? Array.Empty<string>() });

        // 2) Esta versão se aplica a este computador?
        if (!m.IsNewerThan(ctx.Installed)) { Set(UpdatePhase.UpToDate, "Aplicativo atualizado."); HandleRequests(check, approved); return UpdateOutcome.NotNeeded; }
        if (m.IsBlocked) { Set(UpdatePhase.Blocked, $"A versão {m.Version} foi bloqueada pelo fabricante."); HandleRequests(check, approved); return UpdateOutcome.Blocked; }
        if (ctx.Policy.PausedVersions.Contains(m.Version)) { Set(UpdatePhase.Paused, $"A empresa pausou a distribuição da versão {m.Version}."); HandleRequests(check, approved); return UpdateOutcome.Blocked; }
        if (ctx.Policy.PinnedVersion is { } pin && pin != m.Version && Version.TryParse(pin, out var pinned) && Version.TryParse(m.Version, out var offered) && offered > pinned)
        { Set(UpdatePhase.Blocked, $"Versão {m.Version} disponível, mas a empresa fixou a {pin}."); HandleRequests(check, approved); return UpdateOutcome.Blocked; }
        if (!m.CanUpgradeFrom(ctx.Installed)) { Set(UpdatePhase.Blocked, $"A versão {m.Version} exige a {m.MinVersion} ou superior instalada antes."); HandleRequests(check, approved); return UpdateOutcome.Blocked; }
        if (!approved && Bucket(installId) >= ctx.Policy.RolloutPercent)
        { Set(UpdatePhase.Paused, $"Versão {m.Version} em distribuição gradual: ainda não liberada para este computador."); HandleRequests(check, approved); return UpdateOutcome.Blocked; }
        var attempts = store.Attempts.GetValueOrDefault(m.Version);
        if (!approved && attempts >= MaxInstallAttempts)
        { Set(UpdatePhase.Failed, $"A atualização para {m.Version} falhou {attempts} vezes; aguardando nova solicitação."); return UpdateOutcome.Blocked; }
        if (!approved && attempts > 0 && store.LastAttemptAt is { } last && now - last < RetryAfterFailure)
        { Set(UpdatePhase.Failed, $"A última tentativa para {m.Version} falhou; nova tentativa automática em breve."); return UpdateOutcome.Blocked; }

        // 3) Baixar (em segundo plano). O modo manual só baixa depois da aprovação do usuário.
        var mayDownload = approved || mode != UpdateMode.Manual;
        if (readyFile is null || !UpdateDownloader.Intact(m, readyFile))
        {
            readyFile = null;
            if (!mayDownload) { Set(UpdatePhase.Available, $"Versão {m.Version} disponível. Clique em Atualizar para instalar."); return UpdateOutcome.None; }
            if (download is { IsCompleted: false } || now < downloadRetryAt) return UpdateOutcome.None;
            StartDownload(m);
            return UpdateOutcome.None;
        }

        // 4) Pronto: decidir se é a hora de instalar.
        if (mode != UpdateMode.Automatic && !approved) { Set(UpdatePhase.WaitingConfirmation, $"Versão {m.Version} baixada. Confirme para instalar.", 100); return UpdateOutcome.None; }
        if (ctx.Busy) { Set(UpdatePhase.WaitingBusy, "Instalação aguardando o fim da transmissão de tela.", 100); return UpdateOutcome.Blocked; }
        if (!approved)
        {
            if (!ctx.Policy.Window.Permits(now)) { Set(UpdatePhase.WaitingWindow, "Instalação aguardando o horário permitido pela empresa.", 100); return UpdateOutcome.None; }
            if (ctx.UiOpen && ctx.IdleSeconds < 300) { Set(UpdatePhase.WaitingBusy, "Instalação aguardando você terminar de usar o aplicativo.", 100); return UpdateOutcome.None; }
        }
        if (!starter.AppDirWritable())
        { Set(UpdatePhase.ElevationRequired, "Esta instalação exige permissão de administrador para atualizar. Peça à TI para reinstalar por usuário."); HandleRequests(check, approved); return UpdateOutcome.Blocked; }

        // 5) Instalar pelo atualizador independente.
        try
        {
            store.Attempts[m.Version] = attempts + 1; store = store with { LastAttemptAt = now }; SaveStore();
            Set(UpdatePhase.Installing, $"Instalando a versão {m.Version}…", 100);
            launching = true;
            starter.StartUpdater(new UpdatePlan(ctx.Installed, m.Version, readyFile!, latestRaw!, Environment.ProcessId, now));
            HandleRequests(check, true);
            return UpdateOutcome.Launching;
        }
        catch (Exception e) when (e is IOException or InvalidOperationException or System.ComponentModel.Win32Exception or UnauthorizedAccessException)
        {
            launching = false;
            Set(UpdatePhase.Failed, "Não foi possível iniciar o atualizador."); log("atualizador: " + e.Message);
            return UpdateOutcome.Failed;
        }
    }

    void HandleRequests(bool check, bool approved)
    {
        if (check) CheckRequestHandled = true;
        if (approved) InstallRequestHandled = true;
        lock (gate) { checkRequested = false; if (approved) userApproved = false; }
    }

    /// <summary>Chamado depois de informar ao servidor que os pedidos foram tratados.</summary>
    public void ClearHandledFlags() { InstallRequestHandled = false; CheckRequestHandled = false; }

    void StartDownload(UpdateManifest m)
    {
        CancelDownload();
        var cts = new CancellationTokenSource(); downloadCts = cts;
        Set(UpdatePhase.Downloading, $"Baixando a versão {m.Version}…", 0);
        var progress = new Progress<(long Done, long Total)>(p => Publish(s => s with
        {
            Phase = UpdatePhase.Downloading, DownloadedBytes = p.Done, TotalBytes = p.Total, Progress = p.Total > 0 ? (int)(p.Done * 100 / p.Total) : 0,
        }));
        download = Task.Run(async () =>
        {
            try
            {
                var file = await downloader.DownloadAsync(m, progress, cts.Token).ConfigureAwait(false);
                readyFile = file; downloadFailures = 0;
                Publish(s => s with { Phase = UpdatePhase.ReadyToInstall, Progress = 100, DownloadedBytes = m.Size, TotalBytes = m.Size, Message = $"Versão {m.Version} baixada e conferida." });
            }
            catch (OperationCanceledException) { }
            catch (UpdateDownloadException e)
            {
                log("download: " + e.Message);
                downloadFailures++; downloadRetryAt = clock.Now + (e.Permanent ? TimeSpan.FromHours(1) : TimeSpan.FromMinutes(Math.Min(30, 2 << Math.Min(downloadFailures, 4))));
                Publish(s => s with { Phase = UpdatePhase.Failed, Message = e.Message });
            }
            catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException)
            {
                downloadFailures++; downloadRetryAt = clock.Now + TimeSpan.FromMinutes(Math.Min(30, 1 << Math.Min(downloadFailures, 5)));
                log("download: " + e.Message);
                Publish(s => s with { Phase = UpdatePhase.Failed, Message = "Download interrompido (sem conexão ou disco). Será retomado automaticamente." });
            }
        });
    }

    void CancelDownload()
    {
        try { downloadCts?.Cancel(); } catch (ObjectDisposedException) { }
        downloadCts = null;
    }

    /// <summary>Ao encerrar o aplicativo: o arquivo parcial permanece para ser retomado depois.</summary>
    public void Shutdown() => CancelDownload();

    /// <summary>Espera o download em segundo plano (testes).</summary>
    public Task WaitDownloadAsync() => download ?? Task.CompletedTask;
}
