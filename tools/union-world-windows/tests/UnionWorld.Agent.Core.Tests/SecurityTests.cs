using UnionWorld.Agent.Core;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class SecurityTests
{
    const string Project = "https://wmjmtcjpunmzvonlkjcu.supabase.co";
    static DeviceCredentials Creds(string url = Project, string email = "ws-1@devices.unionworld.com.br") =>
        new(url, new string('k', 40), email, new string('p', 64), "ws", "org");

    [Fact] public void Credenciais_do_projeto_oficial_sao_confiaveis() => Assert.True(Creds().IsTrusted(Project));
    [Fact] public void Servidor_falso_e_recusado() => Assert.False(Creds("https://evil.example.com").IsTrusted(Project));
    [Fact] public void Http_simples_e_recusado() => Assert.False(Creds("http://wmjmtcjpunmzvonlkjcu.supabase.co").IsTrusted(Project));
    [Fact] public void Usuario_que_nao_e_de_dispositivo_e_recusado() => Assert.False(Creds(email: "alguem@empresa.com").IsTrusted(Project));

    [Fact]
    public void Credenciais_sobrevivem_ao_armazenamento_protegido()
    {
        var store = new MemorySecretStore();
        store.Save(Creds().Serialize());
        Assert.Equal(Creds(), DeviceCredentials.Deserialize(store.Load()!));
        store.Delete();
        Assert.Null(store.Load());
    }

    [Theory]
    [InlineData("", false)]
    [InlineData("abc", false)]
    [InlineData("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", false)]
    [InlineData("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", true)]
    public void Codigo_de_pareamento_tem_256_bits_hexadecimais(string code, bool valid) => Assert.Equal(valid, EnrollmentClient.IsValidCode(code));

    static string Hash(byte[] bytes) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));

    [Fact]
    public void Atualizacao_so_aceita_o_canal_oficial_com_sha256()
    {
        var good = $$"""{"version":"1.2.0","url":"https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/UnionWorld-Windows-Setup.exe","sha256":"{{new string('a', 64)}}","size":1000}""";
        Assert.NotNull(UpdateManifest.Parse(good));
        Assert.Null(UpdateManifest.Parse(good.Replace("github.com/rafaelartvideo", "evil.com/rafaelartvideo")));
        Assert.Null(UpdateManifest.Parse(good.Replace("releases/download/union-world-windows", "releases/download/outro")));
        Assert.Null(UpdateManifest.Parse(good.Replace("https://", "http://")));
        Assert.Null(UpdateManifest.Parse(good.Replace(new string('a', 64), "123")));
        Assert.Null(UpdateManifest.Parse("{ não é json"));
    }

    [Fact]
    public void Arquivo_adulterado_ou_truncado_e_recusado()
    {
        var content = "instalador"u8.ToArray();
        var path = Path.GetTempFileName();
        try
        {
            File.WriteAllBytes(path, content);
            var manifest = new UpdateManifest("1.2.0", "https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/x.exe", Hash(content), content.Length);
            Assert.True(manifest.Verify(path));
            File.WriteAllBytes(path, "instaladoR"u8.ToArray());
            Assert.False(manifest.Verify(path));
            File.WriteAllBytes(path, content[..4]);
            Assert.False(manifest.Verify(path));
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Somente_versao_mais_nova_e_oferecida()
    {
        var m = new UpdateManifest("1.2.0", "u", "s", 1);
        Assert.True(m.IsNewerThan("1.1.9"));
        Assert.False(m.IsNewerThan("1.2.0"));
        Assert.False(m.IsNewerThan("1.3.0"));
        Assert.False(m.IsNewerThan("lixo"));
    }
}
