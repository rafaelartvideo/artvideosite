using Microsoft.Win32;

namespace UnionWorld.Agent.Windows;

/// <summary>Início automático por usuário (HKCU\...\Run). Sem privilégios de administrador e reversível pelo próprio aplicativo.</summary>
public static class AutoStart
{
    const string KeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string ValueName = "UnionWorldAgent";

    public static bool IsEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(KeyPath);
        return key?.GetValue(ValueName) is string;
    }

    public static void Set(bool enabled, string agentExecutable)
    {
        using var key = Registry.CurrentUser.CreateSubKey(KeyPath);
        if (enabled) key.SetValue(ValueName, $"\"{agentExecutable}\" --background");
        else key.DeleteValue(ValueName, false);
    }
}
