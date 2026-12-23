using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Update;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class UpdateTestBase : IDisposable
{
    protected const string Prefix = "https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/";
    protected readonly ECDsa key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    protected readonly string root = Path.Combine(Path.GetTempPath(), "uw-upd-" + Guid.NewGuid().ToString("N"));
    protected string PublicKey => Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
    protected AppPaths Paths => new(root);
    public virtual void Dispose() { key.Dispose(); try { Directory.Delete(root, true); } catch (IOException) { } }

    protected UpdateManifest Sign(string version, byte[] file, ECDsa? signer = null, string channel = "stable", string[]? notes = null, string? min = null, string[]? blocked = null, string? url = null)
    {
        var m = new UpdateManifest(version, url ?? Prefix + $"UnionWorld-Windows-{version}-b9.exe", Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant(), file.Length,
            null, 2, channel, notes ?? new[] { "Novidade A", "Novidade B" }, "2026-12-24T12:00:00Z", min, blocked);
        var s = signer ?? key;
        return m with
        {
            Signature = Convert.ToBase64String(s.SignData(Encoding.UTF8.GetBytes(m.CanonicalText()), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation)),
            SignatureV2 = Convert.ToBase64String(s.SignData(Encoding.UTF8.GetBytes(m.CanonicalTextV2()), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation)),
        };
    }

    protected static byte[] Installer(int size = 300_000) { var b = new byte[size]; new Random(3).NextBytes(b); return b; }
    protected static string Raw(UpdateManifest m) => JsonSerializer.Serialize(m, new JsonSerializerOptions(JsonSerializerDefaults.Web));
}

public class ManifestTests : UpdateTestBase
{
    [Fact]
    public void Assinatura_v2_cobre_todos_os_campos_usados_na_decisao()
    {
        var file = Installer(); var m = Sign("1.2.0", file, notes: new[] { "a" });
        Assert.True(m.IsAuthentic(PublicKey)); Assert.True(m.IsAuthenticV1(PublicKey));
        Assert.False((m with { Sha256 = new string('a', 64) }).IsAuthentic(PublicKey));
        Assert.False((m with { Url = Prefix + "outro.exe" }).IsAuthentic(PublicKey));
        Assert.False((m with { Version = "9.9.9" }).IsAuthentic(PublicKey));
        Assert.False((m with { Size = m.Size + 1 }).IsAuthentic(PublicKey));
        Assert.False((m with { Channel = "prerelease" }).IsAuthentic(PublicKey));
        Assert.False((m with { Notes = new[] { "b" } }).IsAuthentic(PublicKey));
        Assert.False((m with { MinVersion = "1.0.0" }).IsAuthentic(PublicKey));
        Assert.False((m with { Blocked = new[] { "1.2.0" } }).IsAuthentic(PublicKey));
        Assert.False((m with { PublishedAt = "2026-01-01T00:00:00Z" }).IsAuthentic(PublicKey));
        Assert.False((m with { RequireAuthenticode = true }).IsAuthentic(PublicKey));
        Assert.False((m with { SignatureV2 = null }).IsAuthentic(PublicKey));
        using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        Assert.False(Sign("1.2.0", file, other).IsAuthentic(PublicKey));
    }

    [Fact]
    public void Manifesto_so_com_assinatura_antiga_nao_e_confiavel_para_este_cliente_mas_continua_valido_para_instalacoes_antigas()
    {
        var m = Sign("1.2.0", Installer()) with { SignatureV2 = null };
        Assert.False(m.IsAuthentic(PublicKey));
        Assert.True(m.IsAuthenticV1(PublicKey)); // 0.1.8 e anteriores verificam só o texto v1
    }

    [Fact]
    public void Formato_recusa_origem_estranha_canal_invalido_e_notas_excessivas()
    {
        var m = Sign("1.2.0", Installer());
        Assert.True(m.IsWellFormed());
        Assert.False((m with { Url = "https://evil.example/UnionWorld.exe" }).IsWellFormed());
        Assert.False((m with { Url = "http://github.com" + UpdateManifest.TrustedPathPrefix + "x.exe" }).IsWellFormed());
        Assert.False((m with { Channel = "beta" }).IsWellFormed());
        Assert.False((m with { Notes = Enumerable.Repeat("x", 25).ToList() }).IsWellFormed());
        Assert.False((m with { Notes = new[] { new string('x', 400) } }).IsWellFormed());
        Assert.False((m with { Size = 900_000_000 }).IsWellFormed());
        Assert.Null(UpdateManifest.Parse(new string(' ', 30_000)));
        Assert.Null(UpdateManifest.Parse("{nope"));
    }

    [Fact]
    public void Versao_minima_bloqueio_e_origem_do_download()
    {
        var m = Sign("1.2.0", Installer(), min: "1.1.0", blocked: new[] { "1.2.0" });
        Assert.False(m.CanUpgradeFrom("1.0.9")); Assert.True(m.CanUpgradeFrom("1.1.0")); Assert.True(m.IsBlocked);
        Assert.True(UpdateManifest.IsTrustedDownloadHost(new Uri("https://objects.githubusercontent.com/x")));
        Assert.True(UpdateManifest.IsTrustedDownloadHost(new Uri("https://github.com/x")));
        Assert.False(UpdateManifest.IsTrustedDownloadHost(new Uri("https://githubusercontent.com.evil.io/x")));
        Assert.False(UpdateManifest.IsTrustedDownloadHost(new Uri("http://github.com/x")));
    }
}

public class PolicyTests
{
    [Fact]
    public void Politica_padrao_e_compatibilidade_com_servidor_antigo()
    {
        Assert.Equal(UpdateMode.Automatic, UpdatePolicy.Parse(null).Mode);
        Assert.Equal(UpdateMode.Manual, UpdatePolicy.Parse(JsonNode.Parse("""{"auto":false}""") as JsonObject).Mode);
        Assert.Equal(UpdateMode.Automatic, UpdatePolicy.Parse(JsonNode.Parse("""{"auto":true}""") as JsonObject).Mode);
    }

    [Fact]
    public void Politica_completa_do_crm()
    {
        var json = "{\"mode\":\"download_confirm\",\"channel\":\"prerelease\",\"pinned_version\":\"0.2.0\",\"paused_versions\":[\"0.1.9\",\"lixo\"],\"rollout_percent\":30,"
            + "\"window\":{\"enabled\":true,\"allowed_now\":false,\"ends_at\":\"2026-12-24T22:00:00Z\"},\"requested\":true,\"check_requested\":true}";
        var p = UpdatePolicy.Parse(JsonNode.Parse(json) as JsonObject);
        Assert.Equal(UpdateMode.DownloadConfirm, p.Mode); Assert.Equal("prerelease", p.Channel); Assert.Equal("0.2.0", p.PinnedVersion);
        Assert.Contains("0.1.9", p.PausedVersions); Assert.DoesNotContain("lixo", p.PausedVersions); Assert.Equal(30, p.RolloutPercent);
        Assert.True(p.Window.Enabled && !p.Window.AllowedNow); Assert.True(p.InstallRequested && p.CheckRequested);
        Assert.Equal("stable", UpdatePolicy.Parse(JsonNode.Parse("""{"channel":"x"}""") as JsonObject).Channel);
        Assert.Equal(100, UpdatePolicy.Parse(JsonNode.Parse("""{"rollout_percent":900}""") as JsonObject).RolloutPercent);
    }

    [Fact]
    public void Usuario_so_pode_restringir_o_modo_da_empresa()
    {
        Assert.Equal(UpdateMode.Manual, UpdateModes.Effective(UpdateMode.Automatic, UpdateMode.Manual));
        Assert.Equal(UpdateMode.Manual, UpdateModes.Effective(UpdateMode.Manual, UpdateMode.Automatic));
        Assert.Equal(UpdateMode.DownloadConfirm, UpdateModes.Effective(UpdateMode.DownloadConfirm, null));
    }

    [Fact]
    public void Janela_de_instalacao()
    {
        var now = DateTimeOffset.Parse("2026-12-24T20:00:00Z");
        Assert.True(InstallWindow.Open.Permits(now));
        Assert.False(new InstallWindow(true, false, null).Permits(now));
        Assert.True(new InstallWindow(true, true, now.AddHours(1)).Permits(now));
        Assert.False(new InstallWindow(true, true, now.AddMinutes(1)).Permits(now)); // a janela está acabando: não começa
    }

    [Fact]
    public void Posicao_na_distribuicao_gradual_e_estavel()
    {
        var id = Guid.NewGuid();
        Assert.Equal(UpdateService.Bucket(id), UpdateService.Bucket(id));
        var buckets = Enumerable.Range(0, 400).Select(_ => UpdateService.Bucket(Guid.NewGuid())).ToList();
        Assert.All(buckets, b => Assert.InRange(b, 0, 99));
        Assert.InRange(buckets.Count(b => b < 50), 140, 260);
    }
}

public class DownloaderTests : UpdateTestBase
{
    sealed class RangeHandler(byte[] data, Func<int, bool>? failAt = null, Uri? finalUri = null) : HttpMessageHandler
    {
        public int Requests; public long? LastRangeFrom;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests++;
            var from = request.Headers.Range?.Ranges.FirstOrDefault()?.From ?? 0; LastRangeFrom = request.Headers.Range is null ? null : from;
            var body = data.AsMemory((int)from).ToArray();
            if (failAt?.Invoke(Requests) == true) body = body[..(body.Length / 2)];
            var response = new HttpResponseMessage(from > 0 ? HttpStatusCode.PartialContent : HttpStatusCode.OK) { Content = new ByteArrayContent(body), RequestMessage = new HttpRequestMessage(HttpMethod.Get, finalUri ?? request.RequestUri) };
            if (from > 0) response.Content.Headers.ContentRange = new ContentRangeHeaderValue(from, data.Length - 1, data.Length);
            if (failAt?.Invoke(Requests) == true) response.Content.Headers.ContentLength = data.Length - from; // anuncia mais do que entrega
            return Task.FromResult(response);
        }
    }

    [Fact]
    public async Task Download_completo_confere_e_reporta_progresso()
    {
        var file = Installer(); var m = Sign("1.2.0", file); var reports = new List<(long, long)>();
        var d = new UpdateDownloader(new HttpClient(new RangeHandler(file)), root, _ => long.MaxValue);
        var path = await d.DownloadAsync(m, new Progress<(long, long)>(reports.Add), default);
        Assert.Equal(file, await File.ReadAllBytesAsync(path));
        await Task.Delay(50); Assert.Contains(reports, r => r.Item1 == file.Length);
    }

    [Fact]
    public async Task Download_interrompido_e_retomado_do_ponto_onde_parou()
    {
        var file = Installer(); var m = Sign("1.2.0", file);
        var handler = new RangeHandler(file, n => n == 1);
        var d = new UpdateDownloader(new HttpClient(handler), root, _ => long.MaxValue);
        await Assert.ThrowsAnyAsync<Exception>(() => d.DownloadAsync(m, null, default)); // conexão cai na metade
        var part = d.FileFor(m) + ".part";
        Assert.True(new FileInfo(part).Length is > 0 and < 300_000);
        var path = await d.DownloadAsync(m, null, default);
        Assert.True(handler.LastRangeFrom > 0); // pediu só o restante
        Assert.Equal(file, await File.ReadAllBytesAsync(path));
    }

    [Fact]
    public async Task Parcial_de_outro_pacote_nao_e_reaproveitado()
    {
        var old = Installer(); var file = Installer(); file[5] ^= 7;
        var m1 = Sign("1.2.0", old); var m2 = Sign("1.2.0", file);
        var h = new RangeHandler(old, n => n == 1);
        var d1 = new UpdateDownloader(new HttpClient(h), root, _ => long.MaxValue);
        await Assert.ThrowsAnyAsync<Exception>(() => d1.DownloadAsync(m1, null, default));
        var h2 = new RangeHandler(file);
        var path = await new UpdateDownloader(new HttpClient(h2), root, _ => long.MaxValue).DownloadAsync(m2, null, default);
        Assert.Null(h2.LastRangeFrom); Assert.Equal(file, await File.ReadAllBytesAsync(path));
    }

    [Fact]
    public async Task Arquivo_adulterado_e_descartado_como_permanente()
    {
        var file = Installer(); var evil = (byte[])file.Clone(); evil[10] ^= 1;
        var d = new UpdateDownloader(new HttpClient(new RangeHandler(evil)), root, _ => long.MaxValue);
        var ex = await Assert.ThrowsAsync<UpdateDownloadException>(() => d.DownloadAsync(Sign("1.2.0", file), null, default));
        Assert.True(ex.Permanent);
        Assert.Empty(Directory.GetFiles(root, "*.exe*").Where(f => !f.EndsWith(".meta")));
    }

    [Fact]
    public async Task Arquivo_maior_que_o_declarado_e_recusado()
    {
        var file = Installer(); var bigger = file.Concat(new byte[500]).ToArray();
        var d = new UpdateDownloader(new HttpClient(new RangeHandler(bigger)), root, _ => long.MaxValue);
        await Assert.ThrowsAsync<UpdateDownloadException>(() => d.DownloadAsync(Sign("1.2.0", file), null, default));
    }

    [Fact]
    public async Task Sem_espaco_em_disco_nao_baixa()
    {
        var file = Installer(); var h = new RangeHandler(file);
        var d = new UpdateDownloader(new HttpClient(h), root, _ => 1024);
        var ex = await Assert.ThrowsAsync<UpdateDownloadException>(() => d.DownloadAsync(Sign("1.2.0", file), null, default));
        Assert.Contains("Espaço em disco", ex.Message); Assert.Equal(0, h.Requests);
    }

    [Fact]
    public async Task Redirecionamento_para_origem_nao_autorizada_e_recusado()
    {
        var file = Installer();
        var d = new UpdateDownloader(new HttpClient(new RangeHandler(file, null, new Uri("https://evil.example/x.exe"))), root, _ => long.MaxValue);
        await Assert.ThrowsAsync<UpdateDownloadException>(() => d.DownloadAsync(Sign("1.2.0", file), null, default));
    }
}

public class CycleTests : UpdateTestBase
{
    sealed class Starter : IUpdateStarter
    {
        public UpdatePlan? Plan; public bool Writable = true; public int Recoveries;
        public bool AppDirWritable() => Writable;
        public void StartUpdater(UpdatePlan plan) => Plan = plan;
        public void StartRecovery() => Recoveries++;
        public bool UpdaterRunning() => false;
    }

    sealed class Handler(Func<string, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => Task.FromResult(respond(request.RequestUri!.AbsoluteUri));
    }

    (UpdateService Service, Starter Starter, FakeClock Clock) Build(UpdateManifest manifest, byte[]? served = null, string installed = "1.1.0", Guid? id = null)
    {
        var bytes = served ?? Installer();
        var http = new HttpClient(new Handler(url => url.EndsWith(".json")
            ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Raw(manifest)) }
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) }));
        var starter = new Starter(); var clock = new FakeClock();
        return (new UpdateService(http, ch => Prefix + (ch == "prerelease" ? "latest-prerelease.json" : "latest.json"), PublicKey, Paths, starter, clock, installed, id ?? Guid.NewGuid(), null, _ => long.MaxValue), starter, clock);
    }

    static UpdateContext Ctx(UpdatePolicy? policy = null, string installed = "1.1.0", bool busy = false, bool ui = false, int idle = 999, UpdateMode? local = null) =>
        new(installed, policy ?? UpdatePolicy.Default, busy, ui, idle, local);

    static async Task<UpdateOutcome> Settle(UpdateService s, UpdateContext c)
    {
        var first = await s.TickAsync(c, default);
        await s.WaitDownloadAsync();
        return first is UpdateOutcome.None && s.State.Phase is UpdatePhase.ReadyToInstall or UpdatePhase.Downloading ? await s.TickAsync(c, default) : first;
    }

    [Fact]
    public async Task Automatico_baixa_em_segundo_plano_e_instala_com_o_plano_assinado()
    {
        var file = Installer(); var (s, starter, _) = Build(Sign("1.2.0", file), file);
        Assert.Equal(UpdateOutcome.Launching, await Settle(s, Ctx()));
        Assert.Equal("1.2.0", starter.Plan!.To); Assert.Equal("1.1.0", starter.Plan.From);
        Assert.Equal(file, await File.ReadAllBytesAsync(starter.Plan.InstallerPath));
        Assert.True(UpdateManifest.Parse(starter.Plan.ManifestJson)!.IsAuthentic(PublicKey));
        Assert.Contains("Novidade A", s.State.Notes);
    }

    [Fact]
    public async Task Durante_o_download_o_estado_informa_progresso_e_o_ciclo_nao_bloqueia()
    {
        var file = Installer(); var (s, _, _) = Build(Sign("1.2.0", file), file);
        Assert.Equal(UpdateOutcome.None, await s.TickAsync(Ctx(), default));
        Assert.True(s.State.Phase is UpdatePhase.Downloading or UpdatePhase.ReadyToInstall);
        await s.WaitDownloadAsync(); Assert.Equal(100, s.State.Progress);
    }

    [Fact]
    public async Task Transmissao_ativa_adia_a_instalacao()
    {
        var file = Installer(); var (s, starter, _) = Build(Sign("1.2.0", file), file);
        Assert.Equal(UpdateOutcome.Blocked, await Settle(s, Ctx(busy: true)));
        Assert.Equal(UpdatePhase.WaitingBusy, s.State.Phase); Assert.Null(starter.Plan);
        Assert.Equal(UpdateOutcome.Launching, await s.TickAsync(Ctx(), default));
    }

    [Fact]
    public async Task Janela_de_horario_da_empresa_e_respeitada_mas_pedido_explicito_vale()
    {
        var file = Installer(); var closed = UpdatePolicy.Default with { Window = new InstallWindow(true, false, null) };
        var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await Settle(s, Ctx(closed)); Assert.Equal(UpdatePhase.WaitingWindow, s.State.Phase); Assert.Null(starter.Plan);
        s.Approve();
        Assert.Equal(UpdateOutcome.Launching, await s.TickAsync(Ctx(closed), default)); // o usuário aprovou agora
    }

    [Fact]
    public async Task Usuario_com_o_aplicativo_aberto_e_ativo_nao_e_interrompido()
    {
        var file = Installer(); var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await Settle(s, Ctx(ui: true, idle: 10)); Assert.Equal(UpdatePhase.WaitingBusy, s.State.Phase); Assert.Null(starter.Plan);
        Assert.Equal(UpdateOutcome.Launching, await s.TickAsync(Ctx(ui: true, idle: 900), default));
    }

    [Fact]
    public async Task Modo_baixar_e_confirmar_espera_a_confirmacao()
    {
        var file = Installer(); var policy = UpdatePolicy.Default with { Mode = UpdateMode.DownloadConfirm };
        var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await Settle(s, Ctx(policy)); Assert.Equal(UpdatePhase.WaitingConfirmation, s.State.Phase); Assert.Null(starter.Plan);
        s.Approve();
        Assert.Equal(UpdateOutcome.Launching, await s.TickAsync(Ctx(policy), default));
    }

    [Fact]
    public async Task Modo_manual_nao_baixa_nada_ate_o_usuario_pedir()
    {
        var file = Installer(); var policy = UpdatePolicy.Default with { Mode = UpdateMode.Manual };
        var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await Settle(s, Ctx(policy)); Assert.Equal(UpdatePhase.Available, s.State.Phase);
        Assert.False(Directory.Exists(Paths.Updates) && Directory.GetFiles(Paths.Updates).Any());
        s.Approve();
        await s.TickAsync(Ctx(policy), default); await s.WaitDownloadAsync();
        Assert.Equal(UpdateOutcome.Launching, await s.TickAsync(Ctx(policy), default)); Assert.NotNull(starter.Plan);
    }

    [Fact]
    public async Task Preferencia_local_mais_restritiva_prevalece()
    {
        var file = Installer(); var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await Settle(s, Ctx(local: UpdateMode.Manual)); Assert.Equal(UpdatePhase.Available, s.State.Phase); Assert.Null(starter.Plan);
    }

    [Fact]
    public async Task Versao_pausada_fixada_bloqueada_ou_fora_da_distribuicao_nao_instala()
    {
        var file = Installer(); var m = Sign("1.2.0", file);
        foreach (var (policy, phase) in new (UpdatePolicy, UpdatePhase)[]
        {
            (UpdatePolicy.Default with { PausedVersions = new HashSet<string> { "1.2.0" } }, UpdatePhase.Paused),
            (UpdatePolicy.Default with { PinnedVersion = "1.1.5" }, UpdatePhase.Blocked),
            (UpdatePolicy.Default with { RolloutPercent = 0 }, UpdatePhase.Paused),
        })
        {
            var (s, starter, _) = Build(m, file);
            Assert.Equal(UpdateOutcome.Blocked, await s.TickAsync(Ctx(policy), default));
            Assert.Equal(phase, s.State.Phase); Assert.Null(starter.Plan);
        }
        var (b, bs, _) = Build(Sign("1.2.0", file, blocked: new[] { "1.2.0" }), file);
        Assert.Equal(UpdateOutcome.Blocked, await b.TickAsync(Ctx(), default)); Assert.Null(bs.Plan);
        var (mn, ms, _) = Build(Sign("1.2.0", file, min: "1.1.5"), file);
        Assert.Equal(UpdateOutcome.Blocked, await mn.TickAsync(Ctx(), default)); Assert.Null(ms.Plan);
    }

    [Fact]
    public async Task Distribuicao_gradual_libera_quem_esta_dentro_do_percentual()
    {
        var file = Installer(); var id = Guid.NewGuid(); var bucket = UpdateService.Bucket(id);
        var (s, starter, _) = Build(Sign("1.2.0", file), file, id: id);
        await Settle(s, Ctx(UpdatePolicy.Default with { RolloutPercent = bucket })); Assert.Null(starter.Plan); // 1 abaixo do necessário
        var (s2, starter2, _) = Build(Sign("1.2.0", file), file, id: id);
        await Settle(s2, Ctx(UpdatePolicy.Default with { RolloutPercent = bucket + 1 })); Assert.NotNull(starter2.Plan);
    }

    [Fact]
    public async Task Pedido_do_gestor_ignora_modo_manual_e_distribuicao_gradual()
    {
        var file = Installer(); var policy = UpdatePolicy.Default with { Mode = UpdateMode.Manual, RolloutPercent = 0, InstallRequested = true };
        var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await s.TickAsync(Ctx(policy), default); await s.WaitDownloadAsync();
        Assert.Equal(UpdateOutcome.Launching, await s.TickAsync(Ctx(policy), default)); Assert.NotNull(starter.Plan);
        Assert.True(s.InstallRequestHandled);
    }

    [Fact]
    public async Task Pedido_do_gestor_nao_interrompe_transmissao()
    {
        var file = Installer(); var policy = UpdatePolicy.Default with { InstallRequested = true };
        var (s, starter, _) = Build(Sign("1.2.0", file), file);
        await s.TickAsync(Ctx(policy, busy: true), default); await s.WaitDownloadAsync();
        await s.TickAsync(Ctx(policy, busy: true), default); Assert.Null(starter.Plan);
    }

    [Fact]
    public async Task Nunca_instala_versao_igual_ou_menor()
    {
        var file = Installer();
        Assert.Equal(UpdateOutcome.NotNeeded, await Build(Sign("1.1.0", file), file).Service.TickAsync(Ctx(), default));
        var (s, starter, _) = Build(Sign("1.0.0", file), file, installed: "1.2.0");
        Assert.Equal(UpdateOutcome.NotNeeded, await s.TickAsync(Ctx(installed: "1.2.0", policy: UpdatePolicy.Default with { InstallRequested = true }), default)); Assert.Null(starter.Plan);
    }

    [Fact]
    public async Task Manifesto_sem_assinatura_de_confianca_ou_de_outro_canal_e_ignorado()
    {
        var file = Installer(); using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        foreach (var m in new[] { Sign("9.0.0", file, other), Sign("9.0.0", file) with { SignatureV2 = null }, Sign("9.0.0", file, channel: "prerelease") })
        {
            var (s, starter, _) = Build(m, file);
            Assert.Equal(UpdateOutcome.Failed, await s.TickAsync(Ctx(UpdatePolicy.Default with { InstallRequested = true }), default));
            Assert.Null(starter.Plan);
        }
    }

    [Fact]
    public async Task Canal_de_pre_lancamento_usa_o_manifesto_proprio()
    {
        var file = Installer(); var requested = new List<string>();
        var m = Sign("1.3.0", file, channel: "prerelease");
        var http = new HttpClient(new Handler(url => { requested.Add(url); return url.EndsWith(".json") ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Raw(m)) } : new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(file) }; }));
        var s = new UpdateService(http, ch => Prefix + (ch == "prerelease" ? "latest-prerelease.json" : "latest.json"), PublicKey, Paths, new Starter(), new FakeClock(), "1.1.0", Guid.NewGuid(), null, _ => long.MaxValue);
        await s.TickAsync(Ctx(UpdatePolicy.Default with { Channel = "prerelease" }), default);
        Assert.Contains(requested, u => u.EndsWith("latest-prerelease.json")); Assert.Equal("1.3.0", s.State.Target);
    }

    [Fact]
    public async Task Pacote_adulterado_no_servidor_nao_chega_a_instalar_e_nao_e_repetido_as_cegas()
    {
        var file = Installer(); var evil = (byte[])file.Clone(); evil[7] ^= 1;
        var (s, starter, clock) = Build(Sign("1.2.0", file), evil);
        await s.TickAsync(Ctx(), default); await s.WaitDownloadAsync();
        Assert.Equal(UpdatePhase.Failed, s.State.Phase); Assert.Null(starter.Plan);
        await s.TickAsync(Ctx(), default); Assert.Null(starter.Plan);
    }

    [Fact]
    public async Task Sem_conexao_falha_sem_derrubar_e_tenta_depois()
    {
        var http = new HttpClient(new Handler(_ => throw new HttpRequestException("sem rede")));
        var s = new UpdateService(http, ch => Prefix + "latest.json", PublicKey, Paths, new Starter(), new FakeClock(), "1.1.0", Guid.NewGuid(), null, _ => long.MaxValue);
        Assert.Equal(UpdateOutcome.Failed, await s.TickAsync(Ctx(), default));
        Assert.Equal(UpdateOutcome.None, await s.TickAsync(Ctx(), default)); // não insiste a cada ciclo
    }

    [Fact]
    public async Task Instalacao_protegida_exige_administrador_e_nunca_e_contornada()
    {
        var file = Installer(); var (s, starter, _) = Build(Sign("1.2.0", file), file); starter.Writable = false;
        await Settle(s, Ctx()); Assert.Equal(UpdatePhase.ElevationRequired, s.State.Phase); Assert.Null(starter.Plan);
    }

    [Fact]
    public async Task Tres_falhas_na_mesma_versao_interrompem_o_laco_ate_novo_pedido()
    {
        var file = Installer(); var m = Sign("1.2.0", file); var id = Guid.NewGuid();
        for (var i = 0; i < 3; i++)
        {
            var (s, starter, clock) = Build(m, file, id: id);
            clock.Now = DateTimeOffset.Parse("2026-12-24T10:00:00Z").AddHours(3 * i);
            var outcome = await Settle(s, Ctx());
            Assert.Equal(UpdateOutcome.Launching, outcome);
            File.WriteAllText(Paths.UpdateResult, JsonSerializer.Serialize(new UpdateResult("1.1.0", "1.2.0", UpdateResult.RolledBack, "teste", clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            Assert.Equal("update_failed", s.ResolvePreviousAttempt("1.1.0")?.Type);
        }
        var (s4, starter4, clock4) = Build(m, file, id: id); clock4.Now = DateTimeOffset.Parse("2026-12-25T10:00:00Z");
        Assert.Equal(UpdateOutcome.Blocked, await s4.TickAsync(Ctx(), default)); Assert.Null(starter4.Plan);
        Assert.Contains("3 vezes", s4.State.Message);
        var policy = UpdatePolicy.Default with { InstallRequested = true };
        await s4.TickAsync(Ctx(policy), default); await s4.WaitDownloadAsync();
        Assert.Equal(UpdateOutcome.Launching, await s4.TickAsync(Ctx(policy), default)); // novo pedido explícito libera
    }

    [Fact]
    public async Task Apos_falha_so_tenta_de_novo_depois_do_intervalo()
    {
        var file = Installer(); var m = Sign("1.2.0", file); var id = Guid.NewGuid();
        var (s, _, clock) = Build(m, file, id: id); await Settle(s, Ctx());
        File.WriteAllText(Paths.UpdateResult, JsonSerializer.Serialize(new UpdateResult("1.1.0", "1.2.0", UpdateResult.RolledBack, "x", clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        s.ResolvePreviousAttempt("1.1.0");
        var (s2, starter2, clock2) = Build(m, file, id: id); clock2.Now = clock.Now.AddMinutes(10);
        // o relógio falso é por instância; o estado gravado marca a última tentativa em "agora" do primeiro
        Assert.Equal(UpdateOutcome.Blocked, await s2.TickAsync(Ctx(), default)); Assert.Null(starter2.Plan);
    }

    [Fact]
    public void Resultado_do_atualizador_vira_evento_e_diario_aberto_dispara_recuperacao()
    {
        var (s, starter, clock) = Build(Sign("1.2.0", Installer()));
        Directory.CreateDirectory(root);
        File.WriteAllText(Paths.UpdateResult, JsonSerializer.Serialize(new UpdateResult("1.1.0", "1.2.0", UpdateResult.Applied, null, clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        Assert.Equal(("update_applied", "1.1.0 -> 1.2.0"), s.ResolvePreviousAttempt("1.2.0"));
        Assert.Null(s.ResolvePreviousAttempt("1.2.0")); // consumido
        File.WriteAllText(Paths.UpdateResult, JsonSerializer.Serialize(new UpdateResult("1.1.0", "1.3.0", UpdateResult.Rejected, "assinatura inválida", clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        Assert.Equal("update_rejected", s.ResolvePreviousAttempt("1.2.0")?.Type);
        File.WriteAllText(Paths.UpdateJournal, "{}");
        s.ResolvePreviousAttempt("1.2.0"); Assert.Equal(1, starter.Recoveries);
    }

    [Fact]
    public async Task Pedido_de_verificacao_atualiza_a_consulta_e_e_informado_ao_servidor()
    {
        var file = Installer(); var (s, _, _) = Build(Sign("1.1.0", file), file);
        await s.TickAsync(Ctx(), default);
        s.RequestCheck(); await s.TickAsync(Ctx(), default);
        Assert.True(s.CheckRequestHandled); Assert.NotNull(s.State.CheckedAt);
        s.ClearHandledFlags(); Assert.False(s.CheckRequestHandled);
    }
}
