using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class UpdateTests : IDisposable
{
    const string Prefix = "https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/";
    readonly ECDsa key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    readonly string dir = Path.Combine(Path.GetTempPath(), "uw-update-" + Guid.NewGuid().ToString("N"));
    string PublicKey => Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
    public void Dispose() { key.Dispose(); try { Directory.Delete(dir, true); } catch (IOException) { } }

    UpdateManifest Sign(string version, byte[] file, ECDsa? signer = null, string? url = null)
    {
        var m = new UpdateManifest(version, url ?? Prefix + "UnionWorld-Windows-Setup.exe", Convert.ToHexString(SHA256.HashData(file)).ToLowerInvariant(), file.Length);
        var signature = (signer ?? key).SignData(Encoding.UTF8.GetBytes(m.CanonicalText()), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return m with { Signature = Convert.ToBase64String(signature) };
    }

    sealed class Handler(Func<string, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => Task.FromResult(respond(request.RequestUri!.AbsoluteUri));
    }

    sealed class Launcher : IInstallerLauncher { public string? Path; public void LaunchSilentAndExit(string installerPath) => Path = installerPath; }

    (UpdateService Service, Launcher Launcher, FakeClock Clock) Build(UpdateManifest manifest, byte[] served)
    {
        var json = JsonSerializer.Serialize(manifest, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var http = new HttpClient(new Handler(url => url.EndsWith("latest.json")
            ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json) }
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(served) }));
        var launcher = new Launcher(); var clock = new FakeClock();
        return (new UpdateService(http, Prefix + "latest.json", PublicKey, dir, launcher, clock), launcher, clock);
    }

    static byte[] Installer(int size = 5000) { var b = new byte[size]; new Random(3).NextBytes(b); return b; }

    [Fact]
    public void Assinatura_valida_e_adulteracao_invalida()
    {
        var file = Installer(); var manifest = Sign("1.2.0", file);
        Assert.True(manifest.IsAuthentic(PublicKey));
        Assert.False((manifest with { Sha256 = new string('a', 64) }).IsAuthentic(PublicKey));
        Assert.False((manifest with { Url = Prefix + "outro.exe" }).IsAuthentic(PublicKey));
        Assert.False((manifest with { Version = "9.9.9" }).IsAuthentic(PublicKey));
        Assert.False((manifest with { Size = manifest.Size + 1 }).IsAuthentic(PublicKey));
        Assert.False((manifest with { Signature = null }).IsAuthentic(PublicKey));
        Assert.False((manifest with { Signature = "lixo" }).IsAuthentic(PublicKey));
        using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        Assert.False(Sign("1.2.0", file, other).IsAuthentic(PublicKey));
    }

    [Fact]
    public async Task Atualizacao_assinada_e_nova_e_instalada()
    {
        var file = Installer(); var (service, launcher, _) = Build(Sign("1.2.0", file), file);
        Assert.Equal(UpdateOutcome.Launching, await service.TickAsync("1.1.0", true, null, false, false, default));
        Assert.NotNull(launcher.Path);
        Assert.Equal(file, await File.ReadAllBytesAsync(launcher.Path!));
        Assert.Equal(("update_applied", "1.1.0 -> 1.2.0"), service.ResolvePreviousAttempt("1.2.0"));
    }

    [Fact]
    public async Task Arquivo_trocado_com_manifesto_assinado_e_descartado()
    {
        var file = Installer(); var evil = Installer(); evil[10] ^= 1;
        var (service, launcher, _) = Build(Sign("1.2.0", file), evil);
        Assert.Equal(UpdateOutcome.Failed, await service.TickAsync("1.1.0", true, null, false, false, default));
        Assert.Null(launcher.Path);
    }

    [Fact]
    public async Task Manifesto_sem_assinatura_de_confianca_nunca_instala()
    {
        var file = Installer(); using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var (service, launcher, _) = Build(Sign("9.0.0", file, other), file);
        Assert.Equal(UpdateOutcome.Failed, await service.TickAsync("1.1.0", true, null, true, false, default));
        Assert.Null(launcher.Path);
    }

    [Fact]
    public async Task Politicas_de_atualizacao_sao_respeitadas()
    {
        var file = Installer(); var manifest = Sign("1.2.0", file);
        var (s1, l1, _) = Build(manifest, file);
        Assert.Equal(UpdateOutcome.None, await s1.TickAsync("1.1.0", false, null, false, false, default)); // automática desligada
        Assert.Null(l1.Path);
        var (s2, l2, _) = Build(manifest, file);
        Assert.Equal(UpdateOutcome.Launching, await s2.TickAsync("1.1.0", false, null, true, false, default)); // pedida pelo gestor
        var (s3, l3, _) = Build(manifest, file);
        Assert.Equal(UpdateOutcome.Blocked, await s3.TickAsync("1.1.0", true, "1.1.5", false, false, default)); // versão fixada
        var (s4, l4, _) = Build(manifest, file);
        Assert.Equal(UpdateOutcome.NotNeeded, await s4.TickAsync("1.2.0", true, null, false, false, default)); // já atualizado
        Assert.Equal(UpdateOutcome.NotNeeded, await Build(Sign("1.0.0", file), file).Service.TickAsync("1.2.0", true, null, true, false, default)); // nunca volta versão
        var (s5, l5, _) = Build(manifest, file);
        Assert.Equal(UpdateOutcome.Blocked, await s5.TickAsync("1.1.0", true, null, false, true, default)); // transmissão em andamento
        Assert.Null(l3.Path); Assert.Null(l4.Path); Assert.Null(l5.Path); Assert.NotNull(l2.Path);
    }

    [Fact]
    public async Task Tentativa_sem_efeito_vira_falha_registrada()
    {
        var file = Installer(); var (service, _, clock) = Build(Sign("1.2.0", file), file);
        await service.TickAsync("1.1.0", true, null, false, false, default);
        clock.Now = clock.Now.AddMinutes(11);
        var result = service.ResolvePreviousAttempt("1.1.0");
        Assert.Equal("update_failed", result?.Type);
    }
}

public class CaptureSchedulerTests
{
    static ScreenSync Policy(bool enabled = true) => ScreenSync.Off with { CaptureEnabled = enabled, CaptureIntervalSeconds = 60 };

    [Fact]
    public async Task Desativada_ou_bloqueada_nao_captura_nada()
    {
        var gateway = new FakeGateway(); var screen = new FakeScreen(); var clock = new FakeClock();
        var scheduler = new CaptureScheduler(gateway, screen, clock);
        await scheduler.TickAsync(Policy(false), false, default);
        clock.Now = clock.Now.AddMinutes(10);
        await scheduler.TickAsync(Policy(true), true, default);
        Assert.Equal(0, screen.Captures); Assert.Empty(gateway.Uploads);
    }

    [Fact]
    public async Task Habilitada_envia_uma_captura_por_monitor_no_intervalo()
    {
        var gateway = new FakeGateway(); var screen = new FakeScreen(); var clock = new FakeClock();
        var scheduler = new CaptureScheduler(gateway, screen, clock);
        await scheduler.TickAsync(Policy(), false, default); // arma o primeiro prazo (aleatório curto)
        clock.Now = clock.Now.AddSeconds(31);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Equal(2, gateway.Uploads.Count);
        Assert.All(gateway.Uploads, u => { Assert.True(u.Size >= 1000); Assert.Contains("taken_at", u.Meta); });
        clock.Now = clock.Now.AddSeconds(20);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Equal(2, gateway.Uploads.Count); // ainda dentro do intervalo
    }

    [Fact]
    public async Task Recusa_do_servidor_adia_sem_insistir()
    {
        var gateway = new FakeGateway { UploadResult = () => JsonNode.Parse("""{"ok":false,"reason":"storage_limit"}""") as JsonObject };
        var screen = new FakeScreen(); var clock = new FakeClock();
        var scheduler = new CaptureScheduler(gateway, screen, clock);
        await scheduler.TickAsync(Policy(), false, default);
        clock.Now = clock.Now.AddSeconds(31);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Single(gateway.Uploads);
        clock.Now = clock.Now.AddMinutes(5);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Single(gateway.Uploads); // cota cheia: espera 15 min
        Assert.Contains("storage_limit", scheduler.LastResult);
    }
}
