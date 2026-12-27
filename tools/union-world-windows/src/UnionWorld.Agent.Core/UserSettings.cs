using System.Text.Json;
using UnionWorld.Agent.Core.Update;

namespace UnionWorld.Agent.Core;

/// <summary>
/// Preferências do usuário neste computador (settings.json, fora da pasta do programa: sobrevivem às atualizações).
/// Não guardam credenciais. O modo de atualização do usuário só pode ser mais restritivo que o da empresa.
/// </summary>
public sealed record UserSettings
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    /// <summary>Nulo = seguir a política da empresa. Campos ausentes no arquivo valem o padrão (não "falso").</summary>
    public string? UpdateMode { get; init; }
    public bool Notifications { get; init; } = true;
    /// <summary>Fechar a janela mantém o agente na bandeja; desligado, fechar a janela também encerra o agente.</summary>
    public bool CloseToTray { get; init; } = true;

    public static UserSettings Default { get; } = new();

    /// <summary>Nulo = seguir a política da empresa.</summary>
    public UpdateMode? LocalUpdateMode => UpdateMode is null ? null : UpdateModes.Parse(UpdateMode);

    public static UserSettings Load(string path)
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<UserSettings>(File.ReadAllText(path), Json) ?? Default : Default; }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { return Default; }
    }

    public void Save(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try { File.WriteAllText(temp, JsonSerializer.Serialize(this, Json)); File.Move(temp, path, true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
