using UnionWorld.Agent.Core;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class StoreTests : IDisposable
{
    readonly string dir = Path.Combine(Path.GetTempPath(), "uw-tests-" + Guid.NewGuid().ToString("N"));
    public StoreTests() => Directory.CreateDirectory(dir);
    public void Dispose() { try { Directory.Delete(dir, true); } catch (IOException) { } }

    [Fact]
    public void Fila_sobrevive_ao_reinicio_e_remove_somente_o_confirmado()
    {
        var path = Path.Combine(dir, "q.db");
        using (var store = new SqlitePendingStore(path))
        {
            store.Enqueue("boot", DateTimeOffset.Parse("2026-12-23T10:00:00Z"));
            store.Enqueue("lock", DateTimeOffset.Parse("2026-12-23T10:01:00Z"), "nota");
        }
        using var reopened = new SqlitePendingStore(path);
        var pending = reopened.Peek(10);
        Assert.Equal(2, pending.Count);
        reopened.Acknowledge(new[] { pending[0].Id });
        Assert.Equal("lock", Assert.Single(reopened.Peek(10)).Type);
    }

    [Fact]
    public void Fila_e_limitada_para_nao_crescer_sem_fim()
    {
        using var store = new SqlitePendingStore(Path.Combine(dir, "q2.db"));
        for (var i = 0; i < 650; i++) store.Enqueue("lock", DateTimeOffset.UtcNow);
        Assert.Equal(500, store.Count());
    }

    [Fact]
    public void Estado_chave_valor_e_atualizado_no_lugar()
    {
        using var store = new SqlitePendingStore(Path.Combine(dir, "q3.db"));
        store.SetState("a", "1"); store.SetState("a", "2");
        Assert.Equal("2", store.GetState("a"));
        Assert.Null(store.GetState("b"));
    }

    [Fact]
    public void Status_e_gravado_de_forma_atomica_e_lido_de_volta()
    {
        var path = Path.Combine(dir, "status.json");
        var status = new AgentStatus("online", "ok", DateTimeOffset.UtcNow, "1.0.0", "Caixa", true, 0, DateTimeOffset.UtcNow);
        AgentStatus.Write(path, status);
        Assert.Equal("online", AgentStatus.Read(path)!.State);
        Assert.Empty(Directory.GetFiles(dir, "*.tmp"));
        File.WriteAllText(path, "{ quebrado");
        Assert.Null(AgentStatus.Read(path));
    }
}
