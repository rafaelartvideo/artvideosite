using System.Net;
using System.Text;
using System.Text.Json;
using UnionWorld.Agent.Core;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class AccountLinkTests
{
    const string Url = "https://projeto.supabase.co";
    readonly List<(string Path, string? Auth, string Body)> calls = [];

    sealed class Handler(Func<HttpRequestMessage, string, HttpResponseMessage> respond, List<(string, string?, string)> calls) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
            calls.Add((request.RequestUri!.PathAndQuery, request.Headers.Authorization?.Parameter, body));
            return respond(request, body);
        }
    }

    static HttpResponseMessage Ok(string json) => new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
    AccountLinkClient Client(Func<HttpRequestMessage, string, HttpResponseMessage> respond) => new(new HttpClient(new Handler(respond, calls)), Url, "pk");

    [Fact]
    public async Task Entra_lista_empresas_gera_codigo_e_encerra_a_sessao()
    {
        var code = new string('a', 64);
        var client = Client((request, _) => request.RequestUri!.AbsolutePath switch
        {
            "/auth/v1/token" => Ok("""{"access_token":"tok","user":{"factors":[]}}"""),
            "/rest/v1/rpc/workstations_enrollable_orgs_v1" => Ok("""[{"id":"11111111-1111-1111-1111-111111111111","name":"Empresa A"}]"""),
            "/rest/v1/rpc/workstations_create_code_v1" => Ok($$"""{"code":"{{code}}"}"""),
            _ => Ok("{}"),
        });
        var token = await client.SignInAsync(" a@b.com ", "senha");
        var orgs = await client.OrganizationsAsync(token);
        var created = await client.CreateCodeAsync(token, orgs[0].Id, "PC 1");
        await client.SignOutAsync(token);
        Assert.Equal("tok", token);
        Assert.Equal("Empresa A", orgs[0].Name);
        Assert.Equal(code, created);
        Assert.Contains(calls, c => c.Path == "/auth/v1/logout" && c.Auth == "tok");
        Assert.Contains(calls, c => c.Path.StartsWith("/auth/v1/token") && c.Body.Contains("\"email\":\"a@b.com\""));
        Assert.DoesNotContain(calls, c => c.Path.Contains("service", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task Conta_com_duas_etapas_nao_entra_e_a_sessao_e_encerrada()
    {
        var client = Client((request, _) => request.RequestUri!.AbsolutePath == "/auth/v1/token"
            ? Ok("""{"access_token":"tok","user":{"factors":[{"status":"verified"}]}}""") : Ok("{}"));
        var error = await Assert.ThrowsAsync<EnrollmentException>(() => client.SignInAsync("a@b.com", "senha"));
        Assert.Contains("duas etapas", error.Message);
        Assert.Contains(calls, c => c.Path == "/auth/v1/logout");
    }

    [Fact]
    public async Task Senha_errada_e_falta_de_permissao_tem_mensagem_clara()
    {
        var client = Client((request, _) => new HttpResponseMessage(request.RequestUri!.AbsolutePath == "/auth/v1/token" ? HttpStatusCode.BadRequest : HttpStatusCode.Forbidden));
        Assert.Contains("incorretos", (await Assert.ThrowsAsync<EnrollmentException>(() => client.SignInAsync("a@b.com", "x"))).Message);
        Assert.Contains("permissão", (await Assert.ThrowsAsync<EnrollmentException>(() => client.CreateCodeAsync("tok", Guid.NewGuid(), "PC"))).Message);
        await Assert.ThrowsAsync<EnrollmentException>(() => client.SignInAsync("", "x"));
    }

    [Fact]
    public async Task Codigo_malformado_do_servidor_e_recusado()
    {
        var client = Client((_, _) => Ok("""{"code":"curto"}"""));
        await Assert.ThrowsAsync<EnrollmentException>(() => client.CreateCodeAsync("tok", Guid.NewGuid(), "PC"));
    }

    [Fact]
    public void Detecta_fator_verificado_somente_quando_verificado()
    {
        using var verified = JsonDocument.Parse("""{"user":{"factors":[{"status":"unverified"},{"status":"verified"}]}}""");
        using var pending = JsonDocument.Parse("""{"user":{"factors":[{"status":"unverified"}]}}""");
        using var none = JsonDocument.Parse("""{"user":{}}""");
        Assert.True(AccountLinkClient.HasVerifiedFactor(verified.RootElement));
        Assert.False(AccountLinkClient.HasVerifiedFactor(pending.RootElement));
        Assert.False(AccountLinkClient.HasVerifiedFactor(none.RootElement));
    }

    [Fact]
    public async Task Desvincula_pela_funcao_do_crm_com_a_sessao_do_usuario()
    {
        var id = "22222222-2222-2222-2222-222222222222";
        var client = Client((_, _) => Ok("""{"revoked":true,"identityDisabled":true}"""));
        await client.RevokeAsync("tok", id);
        var call = Assert.Single(calls);
        Assert.Equal("/functions/v1/workstation-revoke", call.Path);
        Assert.Equal("tok", call.Auth);
        Assert.Contains(id, call.Body);
    }

    [Theory]
    [InlineData(HttpStatusCode.Forbidden, "permissão")]
    [InlineData(HttpStatusCode.BadGateway, "502")]
    public async Task Desvinculacao_recusada_nao_apaga_nada_e_explica(HttpStatusCode status, string expected)
    {
        var client = Client((_, _) => new HttpResponseMessage(status));
        var error = await Assert.ThrowsAsync<EnrollmentException>(() => client.RevokeAsync("tok", "22222222-2222-2222-2222-222222222222"));
        Assert.Contains(expected, error.Message);
    }

    [Fact]
    public async Task Desvinculacao_recusa_identificador_invalido_sem_chamar_a_rede()
    {
        var client = Client((_, _) => Ok("{}"));
        await Assert.ThrowsAsync<EnrollmentException>(() => client.RevokeAsync("tok", "../../x"));
        Assert.Empty(calls);
    }
}
