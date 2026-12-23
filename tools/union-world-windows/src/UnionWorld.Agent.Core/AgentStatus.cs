using System.Text.Json;

namespace UnionWorld.Agent.Core;

public sealed record AgentStatus(string State, string Message, DateTimeOffset? LastSyncUtc, string AgentVersion, string? WorkstationName,
    bool MonitoringActive, int PendingEvents, DateTimeOffset UpdatedUtc)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    /// <summary>Gravação atômica: a interface lê este arquivo e nunca vê uma versão pela metade.</summary>
    public static void Write(string path, AgentStatus status)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try { File.WriteAllText(temp, JsonSerializer.Serialize(status, Json)); File.Move(temp, path, true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    public static AgentStatus? Read(string path)
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<AgentStatus>(File.ReadAllText(path), Json) : null; }
        catch (Exception e) when (e is IOException or JsonException) { return null; }
    }

    /// <summary>Sem atualização por mais que o dobro do prazo, o agente é tratado como parado.</summary>
    public bool IsStale(DateTimeOffset now, TimeSpan tolerance) => now - UpdatedUtc > tolerance;
}
