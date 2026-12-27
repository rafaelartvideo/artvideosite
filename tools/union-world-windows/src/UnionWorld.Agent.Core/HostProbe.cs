namespace UnionWorld.Agent.Core;

/// <summary>Leituras do sistema. Somente metadados agregáveis: sem teclas, sem texto, sem título de janela, sem tela.</summary>
public interface IHostProbe
{
    string Hostname { get; }
    string OsDescription { get; }
    string WindowsUser { get; }
    bool IsSessionLocked();
    /// <summary>Segundos desde a última entrada do usuário (API nativa; não registra o que foi digitado).</summary>
    int IdleSeconds();
    /// <summary>Somente o nome do processo em primeiro plano (sem título da janela).</summary>
    string? ForegroundProcessName();
    IReadOnlyDictionary<string, object> Inventory();
}

public interface IClock
{
    DateTimeOffset Now { get; }
}

public sealed class SystemClock : IClock
{
    public DateTimeOffset Now => DateTimeOffset.UtcNow;
}
