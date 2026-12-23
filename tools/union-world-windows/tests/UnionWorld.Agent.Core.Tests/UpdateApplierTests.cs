using System.Text.Json;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Update;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class UpdateApplierTests : UpdateTestBase
{
    sealed class FakeHost(AppPaths paths) : IUpdateHost
    {
        public Func<int> Installer = () => 0;                 // código de saída
        public Action? InstallEffect;                         // o que o instalador faz nos arquivos
        public bool Healthy = true, AuthenticodeOk = true, AgentExits = true, Throw;
        public List<string> Calls { get; } = new();
        public string? Display = "0.1.8"; public bool RecoveryRegistered;
        public Task<bool> WaitProcessExitAsync(int pid, TimeSpan timeout, CancellationToken ct) { Calls.Add("wait"); return Task.FromResult(AgentExits); }
        public bool IsStillAlive(int pid) => !AgentExits;
        public void CloseApplications(TimeSpan grace) => Calls.Add("close");
        public Task<int> RunInstallerAsync(string installerPath, TimeSpan timeout, CancellationToken ct)
        {
            Calls.Add("install"); if (Throw) throw new IOException("disco cheio");
            InstallEffect?.Invoke(); return Task.FromResult(Installer());
        }
        public void StartAgent(string agentExe) => Calls.Add("start");
        public string? InstalledVersion(string appDir)
        {
            var f = Path.Combine(appDir, "UnionWorld-Agent.exe");
            return File.Exists(f) ? File.ReadAllText(f).Replace("ver=", "").Trim() : null;
        }
        public Task<bool> WaitHealthyAsync(string expectedVersion, DateTimeOffset since, TimeSpan timeout, CancellationToken ct) => Task.FromResult(Healthy || InstalledVersion(paths.AppDir) != expectedVersion);
        public bool VerifyAuthenticode(string path) => AuthenticodeOk;
        public string? GetDisplayVersion() => Display;
        public void SetDisplayVersion(string version) => Display = version;
        public void RegisterRecovery(string updaterExe) => RecoveryRegistered = true;
        public void ClearRecovery() => RecoveryRegistered = false;
        public long FreeSpace(string path) => long.MaxValue;
    }

    readonly FakeClock clock = new();
    FakeHost host = null!;

    (UpdateApplier Applier, UpdatePlan Plan, byte[] File) Arrange(string from = "0.1.8", string to = "0.1.9", Action<UpdateManifest>? tweak = null, bool sign = true, string? min = null)
    {
        var p = Paths; Directory.CreateDirectory(p.AppDir); Directory.CreateDirectory(p.Updates);
        File.WriteAllText(Path.Combine(p.AppDir, "UnionWorld-Agent.exe"), "ver=" + from);
        File.WriteAllText(Path.Combine(p.AppDir, "UnionWorld.exe"), "ui-" + from);
        File.WriteAllText(Path.Combine(p.AppDir, "unins000.exe"), "uninstall-" + from);
        // dados do usuário (fora da pasta do programa): login, vínculo, identidade, preferências
        File.WriteAllText(p.Credentials, "credencial-dpapi"); File.WriteAllText(p.InstallId, "id-da-instalacao"); File.WriteAllText(p.Settings, "{\"updateMode\":\"manual\"}");
        var bytes = Installer(); var manifest = Sign(to, bytes, min: min);
        tweak?.Invoke(manifest);
        var installer = Path.Combine(p.Updates, $"UnionWorld-Windows-Setup-{to}.exe"); File.WriteAllBytes(installer, bytes);
        host = new FakeHost(p)
        {
            InstallEffect = () =>
            {
                File.WriteAllText(Path.Combine(p.AppDir, "UnionWorld-Agent.exe"), "ver=" + to);
                File.WriteAllText(Path.Combine(p.AppDir, "UnionWorld.exe"), "ui-" + to);
                File.WriteAllText(Path.Combine(p.AppDir, "novo.dll"), "novo");
                host.Display = to;
            },
        };
        var plan = new UpdatePlan(from, to, installer, Raw(sign ? manifest : manifest with { SignatureV2 = null }), 1234, clock.Now);
        return (new UpdateApplier(p, host, clock, PublicKey) { AgentExitTimeout = TimeSpan.FromMilliseconds(10) }, plan, bytes);
    }

    void AssertUserDataPreserved()
    {
        Assert.Equal("credencial-dpapi", File.ReadAllText(Paths.Credentials)); Assert.Equal("id-da-instalacao", File.ReadAllText(Paths.InstallId));
        Assert.Equal("{\"updateMode\":\"manual\"}", File.ReadAllText(Paths.Settings));
    }

    [Fact]
    public async Task Atualizacao_completa_substitui_o_programa_e_preserva_login_vinculo_e_preferencias()
    {
        var (applier, plan, _) = Arrange();
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.Applied, result.Outcome);
        Assert.Equal("ver=0.1.9", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
        Assert.True(File.Exists(Path.Combine(Paths.AppDir, "novo.dll")));
        AssertUserDataPreserved();
        Assert.Equal(new[] { "wait", "close", "install", "start" }, host.Calls);
        Assert.False(host.RecoveryRegistered); Assert.False(File.Exists(Paths.UpdateJournal));
        Assert.Equal(UpdateResult.Applied, UpdateApplier.ReadResult(Paths.UpdateResult)!.Outcome);
        Assert.Empty(Directory.GetFiles(Paths.Updates, "UnionWorld-Windows-Setup-*")); // instalador baixado já usado
    }

    [Fact]
    public async Task Pacote_adulterado_depois_do_download_e_recusado_sem_tocar_em_nada()
    {
        var (applier, plan, bytes) = Arrange();
        bytes[3] ^= 1; File.WriteAllBytes(plan.InstallerPath, bytes);
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.Rejected, result.Outcome); Assert.Contains("SHA-256", result.Reason);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
        Assert.DoesNotContain("install", host.Calls); AssertUserDataPreserved();
    }

    [Fact]
    public async Task Manifesto_sem_assinatura_valida_ou_com_versao_trocada_e_recusado()
    {
        var (a1, p1, _) = Arrange(sign: false);
        Assert.Equal(UpdateResult.Rejected, (await a1.RunAsync(p1, default)).Outcome);
        var (a2, p2, _) = Arrange();
        Assert.Equal(UpdateResult.Rejected, (await a2.RunAsync(p2 with { To = "0.1.10" }, default)).Outcome);
        Assert.DoesNotContain("install", host.Calls);
    }

    [Fact]
    public async Task Nao_instala_versao_igual_menor_ou_que_exige_versao_minima()
    {
        var (a1, p1, _) = Arrange(from: "0.1.9", to: "0.1.9");
        Assert.Equal(UpdateResult.Rejected, (await a1.RunAsync(p1, default)).Outcome);
        var (a2, p2, _) = Arrange(from: "0.1.5", to: "0.1.9", min: "0.1.8");
        Assert.Contains("mínima", (await a2.RunAsync(p2, default)).Reason);
        var (a3, p3, _) = Arrange(); File.WriteAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe"), "ver=0.2.0");
        Assert.Equal(UpdateResult.Rejected, (await a3.RunAsync(p3, default)).Outcome); // a pasta já tem versão maior
    }

    [Fact]
    public async Task Instalador_fora_da_pasta_de_atualizacoes_e_recusado()
    {
        var (applier, plan, bytes) = Arrange();
        var outside = Path.Combine(root, "x.exe"); File.WriteAllBytes(outside, bytes);
        Assert.Contains("fora da pasta", (await applier.RunAsync(plan with { InstallerPath = outside }, default)).Reason);
    }

    [Fact]
    public async Task Authenticode_exigido_e_ausente_bloqueia()
    {
        var p = Paths; Directory.CreateDirectory(p.AppDir); Directory.CreateDirectory(p.Updates);
        File.WriteAllText(Path.Combine(p.AppDir, "UnionWorld-Agent.exe"), "ver=0.1.8");
        var bytes = Installer(); var m = Sign("0.1.9", bytes);
        m = m with { RequireAuthenticode = true };
        m = m with { SignatureV2 = Convert.ToBase64String(key.SignData(System.Text.Encoding.UTF8.GetBytes(m.CanonicalTextV2()), System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.DSASignatureFormat.IeeeP1363FixedFieldConcatenation)) };
        var installer = Path.Combine(p.Updates, "UnionWorld-Windows-Setup-0.1.9.exe"); File.WriteAllBytes(installer, bytes);
        host = new FakeHost(p) { AuthenticodeOk = false };
        var result = await new UpdateApplier(p, host, clock, PublicKey).RunAsync(new UpdatePlan("0.1.8", "0.1.9", installer, Raw(m), 0, clock.Now), default);
        Assert.Contains("Authenticode", result.Reason);
        host.AuthenticodeOk = true; host.InstallEffect = () => File.WriteAllText(Path.Combine(p.AppDir, "UnionWorld-Agent.exe"), "ver=0.1.9");
        Assert.Equal(UpdateResult.Applied, (await new UpdateApplier(p, host, clock, PublicKey).RunAsync(new UpdatePlan("0.1.8", "0.1.9", installer, Raw(m), 0, clock.Now), default)).Outcome);
    }

    [Fact]
    public async Task Instalador_que_falha_restaura_a_versao_anterior_inclusive_arquivos_novos()
    {
        var (applier, plan, _) = Arrange();
        host.Installer = () => 5; // código de erro depois de já ter trocado arquivos
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.RolledBack, result.Outcome); Assert.Contains("5", result.Reason);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
        Assert.Equal("ui-0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld.exe")));
        Assert.False(File.Exists(Path.Combine(Paths.AppDir, "novo.dll"))); // o que a versão nova criou sai
        Assert.Equal("0.1.8", host.Display); AssertUserDataPreserved();
        Assert.Equal("start", host.Calls[^1]);
    }

    [Fact]
    public async Task Nova_versao_que_nao_fica_saudavel_volta_para_a_anterior()
    {
        var (applier, plan, _) = Arrange(); host.Healthy = false;
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.RolledBack, result.Outcome); Assert.Contains("saudável", result.Reason);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
        AssertUserDataPreserved();
    }

    [Fact]
    public async Task Instalador_que_instala_versao_errada_e_desfeito()
    {
        var (applier, plan, _) = Arrange();
        host.InstallEffect = () => File.WriteAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe"), "ver=0.0.1");
        Assert.Equal(UpdateResult.RolledBack, (await applier.RunAsync(plan, default)).Outcome);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
    }

    [Fact]
    public async Task Erro_de_disco_no_meio_da_instalacao_tambem_faz_rollback()
    {
        var (applier, plan, _) = Arrange(); host.Throw = true;
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.RolledBack, result.Outcome); Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
    }

    [Fact]
    public async Task Aplicativo_que_nao_encerra_aborta_antes_de_alterar_arquivos()
    {
        var (applier, plan, _) = Arrange(); host.AgentExits = false;
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.Rejected, result.Outcome); Assert.DoesNotContain("install", host.Calls);
        Assert.False(File.Exists(Paths.UpdateJournal));
    }

    [Fact]
    public async Task Interrupcao_com_diario_na_fase_de_instalacao_e_recuperada_pela_copia()
    {
        var (applier, plan, _) = Arrange();
        // simula queda de energia: instalador tinha trocado metade dos arquivos e o diário ficou aberto
        var backup = Path.Combine(Paths.Rollback, "0.1.8"); Directory.CreateDirectory(backup);
        foreach (var f in Directory.GetFiles(Paths.AppDir)) File.Copy(f, Path.Combine(backup, Path.GetFileName(f)));
        File.WriteAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe"), "corrompido"); File.WriteAllText(Path.Combine(Paths.AppDir, "meio.tmp"), "x");
        File.WriteAllText(Paths.UpdateJournal, JsonSerializer.Serialize(new UpdateJournal("0.1.8", "0.1.9", UpdatePhaseMark.Installing, backup, "0.1.8", clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var result = await applier.RecoverAsync(default);
        Assert.Equal(UpdateResult.RolledBack, result!.Outcome);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe"))); Assert.False(File.Exists(Path.Combine(Paths.AppDir, "meio.tmp")));
        Assert.False(File.Exists(Paths.UpdateJournal)); AssertUserDataPreserved();
    }

    [Fact]
    public async Task Recuperacao_depois_de_instalar_com_sucesso_apenas_conclui()
    {
        var (applier, _, _) = Arrange();
        File.WriteAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe"), "ver=0.1.9");
        File.WriteAllText(Paths.UpdateJournal, JsonSerializer.Serialize(new UpdateJournal("0.1.8", "0.1.9", UpdatePhaseMark.Installed, Path.Combine(Paths.Rollback, "0.1.8"), "0.1.8", clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        Assert.Equal(UpdateResult.Applied, (await applier.RecoverAsync(default))!.Outcome);
    }

    [Fact]
    public async Task Recuperacao_antes_de_alterar_arquivos_so_reinicia_o_aplicativo()
    {
        var (applier, _, _) = Arrange();
        File.WriteAllText(Paths.UpdateJournal, JsonSerializer.Serialize(new UpdateJournal("0.1.8", "0.1.9", UpdatePhaseMark.Closing, "", null, clock.Now), new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        Assert.Equal(UpdateResult.Rejected, (await applier.RecoverAsync(default))!.Outcome);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
        Assert.Null(await applier.RecoverAsync(default)); // idempotente: sem diário, nada a fazer
    }

    [Fact]
    public async Task Sem_espaco_para_a_copia_de_seguranca_nao_comeca()
    {
        var (_, plan, _) = Arrange();
        var applier = new UpdateApplier(Paths, new LowDiskHost(host), clock, PublicKey);
        var result = await applier.RunAsync(plan, default);
        Assert.Equal(UpdateResult.Rejected, result.Outcome); Assert.Contains("espaço", result.Reason);
        Assert.Equal("ver=0.1.8", File.ReadAllText(Path.Combine(Paths.AppDir, "UnionWorld-Agent.exe")));
    }

    sealed class LowDiskHost(IUpdateHost inner) : IUpdateHost
    {
        public Task<bool> WaitProcessExitAsync(int pid, TimeSpan t, CancellationToken ct) => inner.WaitProcessExitAsync(pid, t, ct);
        public bool IsStillAlive(int pid) => inner.IsStillAlive(pid);
        public void CloseApplications(TimeSpan g) => inner.CloseApplications(g);
        public Task<int> RunInstallerAsync(string p, TimeSpan t, CancellationToken ct) => inner.RunInstallerAsync(p, t, ct);
        public void StartAgent(string e) => inner.StartAgent(e);
        public string? InstalledVersion(string d) => inner.InstalledVersion(d);
        public Task<bool> WaitHealthyAsync(string v, DateTimeOffset s, TimeSpan t, CancellationToken ct) => inner.WaitHealthyAsync(v, s, t, ct);
        public bool VerifyAuthenticode(string p) => inner.VerifyAuthenticode(p);
        public string? GetDisplayVersion() => inner.GetDisplayVersion();
        public void SetDisplayVersion(string v) => inner.SetDisplayVersion(v);
        public void RegisterRecovery(string u) => inner.RegisterRecovery(u);
        public void ClearRecovery() => inner.ClearRecovery();
        public long FreeSpace(string path) => 1024;
    }
}
