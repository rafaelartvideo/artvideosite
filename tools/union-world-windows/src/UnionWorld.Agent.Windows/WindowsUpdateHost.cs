using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Update;

namespace UnionWorld.Agent.Windows;

/// <summary>Operações do atualizador no Windows: processos do usuário, instalador Inno, registro por usuário (HKCU) e Authenticode.</summary>
public sealed class WindowsUpdateHost(AppPaths paths, Action<string> log) : IUpdateHost
{
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\{7B1F7D5E-3C0A-4E55-9C0B-5A0D6D2D9A41}_is1";
    const string RunOnceKey = @"Software\Microsoft\Windows\CurrentVersion\RunOnce";
    const string RunOnceName = "UnionWorldUpdateRecovery";
    static readonly string[] ProcessNames = ["UnionWorld", "UnionWorld-Agent"];

    public async Task<bool> WaitProcessExitAsync(int pid, TimeSpan timeout, CancellationToken ct)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct); cts.CancelAfter(timeout);
            try { await process.WaitForExitAsync(cts.Token).ConfigureAwait(false); return true; }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return false; }
        }
        catch (ArgumentException) { return true; } // o processo já não existe
    }

    public bool IsStillAlive(int pid)
    {
        if (pid <= 0) return false;
        try { using var p = Process.GetProcessById(pid); return !p.HasExited; } catch (ArgumentException) { return false; }
    }

    /// <summary>Só fecha processos que rodam a partir da pasta do programa (nunca outro "UnionWorld" qualquer).</summary>
    public void CloseApplications(TimeSpan grace)
    {
        var mine = new List<Process>();
        foreach (var name in ProcessNames)
            foreach (var process in Process.GetProcessesByName(name))
            {
                try
                {
                    var path = process.MainModule?.FileName;
                    if (path is not null && path.StartsWith(paths.AppDir, StringComparison.OrdinalIgnoreCase) && process.Id != Environment.ProcessId) mine.Add(process);
                    else process.Dispose();
                }
                catch (Exception e) when (e is Win32Exception or InvalidOperationException) { process.Dispose(); }
            }
        foreach (var process in mine) { try { process.CloseMainWindow(); } catch (InvalidOperationException) { } }
        var deadline = DateTime.UtcNow + grace;
        foreach (var process in mine)
        {
            try
            {
                var left = deadline - DateTime.UtcNow;
                if (left > TimeSpan.Zero) process.WaitForExit((int)left.TotalMilliseconds);
                if (!process.HasExited) { log("encerrando à força " + process.ProcessName); process.Kill(true); process.WaitForExit(5000); }
            }
            catch (Exception e) when (e is InvalidOperationException or Win32Exception) { }
            finally { process.Dispose(); }
        }
    }

    public async Task<int> RunInstallerAsync(string installerPath, TimeSpan timeout, CancellationToken ct)
    {
        // Sem /TASKS: o instalador lembra o que o usuário escolheu na primeira instalação (início automático inclusive).
        var info = new ProcessStartInfo(installerPath, $"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /LOG=\"{paths.InstallerLog}\"")
        { UseShellExecute = false, CreateNoWindow = true };
        using var process = Process.Start(info) ?? throw new InvalidOperationException("Não foi possível iniciar o instalador.");
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct); cts.CancelAfter(timeout);
        try { await process.WaitForExitAsync(cts.Token).ConfigureAwait(false); return process.ExitCode; }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            try { process.Kill(true); } catch (Exception e) when (e is InvalidOperationException or Win32Exception) { }
            return -1;
        }
    }

    public void StartAgent(string agentExe)
    {
        if (!File.Exists(agentExe)) throw new FileNotFoundException("Agente ausente.", agentExe);
        Process.Start(new ProcessStartInfo(agentExe, "--background") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetDirectoryName(agentExe)! })?.Dispose();
    }

    public string? InstalledVersion(string appDir)
    {
        try
        {
            var exe = Path.Combine(appDir, "UnionWorld-Agent.exe");
            if (!File.Exists(exe)) return null;
            var v = FileVersionInfo.GetVersionInfo(exe);
            return $"{v.FileMajorPart}.{v.FileMinorPart}.{v.FileBuildPart}";
        }
        catch (Exception e) when (e is IOException or FileNotFoundException) { return null; }
    }

    public async Task<bool> WaitHealthyAsync(string expectedVersion, DateTimeOffset since, TimeSpan timeout, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline && !ct.IsCancellationRequested)
        {
            var status = AgentStatus.Read(paths.Status);
            if (status is not null && status.AgentVersion == expectedVersion && status.UpdatedUtc >= since - TimeSpan.FromSeconds(2) && status.State is not ("starting" or "stopped")) return true;
            await Task.Delay(500, ct).ConfigureAwait(false);
        }
        return false;
    }

    public string? GetDisplayVersion()
    {
        using var key = Registry.CurrentUser.OpenSubKey(UninstallKey);
        return key?.GetValue("DisplayVersion") as string;
    }

    public void SetDisplayVersion(string version)
    {
        using var key = Registry.CurrentUser.OpenSubKey(UninstallKey, true);
        key?.SetValue("DisplayVersion", version);
    }

    public void RegisterRecovery(string updaterExe)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunOnceKey);
        key.SetValue(RunOnceName, $"\"{updaterExe}\" --recover-update");
    }

    public void ClearRecovery()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunOnceKey, true);
        key?.DeleteValue(RunOnceName, false);
    }

    public long FreeSpace(string path) => new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path))!).AvailableFreeSpace;

    // ---- Authenticode (preparado para quando houver certificado de assinatura de código) ----
    public bool VerifyAuthenticode(string path)
    {
        var file = new WinTrustFileInfo { cbStruct = (uint)Marshal.SizeOf<WinTrustFileInfo>(), pcwszFilePath = path };
        var filePtr = Marshal.AllocHGlobal(Marshal.SizeOf<WinTrustFileInfo>());
        try
        {
            Marshal.StructureToPtr(file, filePtr, false);
            var data = new WinTrustData
            {
                cbStruct = (uint)Marshal.SizeOf<WinTrustData>(), dwUIChoice = 2 /* none */, fdwRevocationChecks = 0, dwUnionChoice = 1 /* file */,
                pFile = filePtr, dwStateAction = 0, dwProvFlags = 0x00000010 /* WTD_CACHE_ONLY_URL_RETRIEVAL */,
            };
            var action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE"); // WINTRUST_ACTION_GENERIC_VERIFY_V2
            return WinVerifyTrust(IntPtr.Zero, ref action, ref data) == 0;
        }
        finally { Marshal.FreeHGlobal(filePtr); }
    }

    [DllImport("wintrust.dll", ExactSpelling = true, SetLastError = false, CharSet = CharSet.Unicode)]
    static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref WinTrustData data);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WinTrustFileInfo { public uint cbStruct; [MarshalAs(UnmanagedType.LPWStr)] public string pcwszFilePath; public IntPtr hFile; public IntPtr pgKnownSubject; }

    [StructLayout(LayoutKind.Sequential)]
    struct WinTrustData
    {
        public uint cbStruct; public IntPtr pPolicyCallbackData; public IntPtr pSIPClientData; public uint dwUIChoice; public uint fdwRevocationChecks;
        public uint dwUnionChoice; public IntPtr pFile; public uint dwStateAction; public IntPtr hWVTStateData; public IntPtr pwszURLReference;
        public uint dwProvFlags; public uint dwUIContext; public IntPtr pSignatureSettings;
    }
}

/// <summary>Inicia o atualizador independente: uma cópia do executável fora da pasta do programa (assim ele pode substituí-la).</summary>
public sealed class WindowsUpdateStarter(AppPaths paths, Action exitApplication, Action<string> log) : IUpdateStarter
{
    public bool AppDirWritable()
    {
        try
        {
            // Só se atualiza a instalação padrão do usuário; pasta protegida (por máquina) ou fora do padrão nunca é tocada.
            if (!string.Equals(Path.GetFullPath(AppContext.BaseDirectory).TrimEnd('\\'), Path.GetFullPath(paths.AppDir).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return false;
            var probe = Path.Combine(paths.AppDir, ".write-test-" + Guid.NewGuid().ToString("N"));
            File.WriteAllText(probe, "x"); File.Delete(probe);
            return true;
        }
        catch (Exception e) when (e is UnauthorizedAccessException or IOException) { return false; }
    }

    string PrepareUpdaterCopy()
    {
        Directory.CreateDirectory(paths.UpdaterDir);
        var source = Environment.ProcessPath ?? throw new InvalidOperationException("Executável desconhecido.");
        var target = paths.UpdaterExe;
        var stale = !File.Exists(target) || new FileInfo(target).Length != new FileInfo(source).Length || File.GetLastWriteTimeUtc(target) != File.GetLastWriteTimeUtc(source);
        if (stale) { File.Copy(source, target, true); File.SetLastWriteTimeUtc(target, File.GetLastWriteTimeUtc(source)); }
        return target;
    }

    public void StartUpdater(UpdatePlan plan)
    {
        var updater = PrepareUpdaterCopy();
        UpdateApplier.WritePlan(paths.UpdatePlan, plan);
        log($"iniciando atualizador {plan.From} -> {plan.To}");
        Process.Start(new ProcessStartInfo(updater, $"--apply-update \"{paths.UpdatePlan}\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = paths.UpdaterDir })?.Dispose();
        exitApplication();
    }

    public void StartRecovery()
    {
        if (!File.Exists(paths.UpdaterExe)) return;
        log("iniciando recuperação de atualização interrompida");
        Process.Start(new ProcessStartInfo(paths.UpdaterExe, "--recover-update") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = paths.UpdaterDir })?.Dispose();
    }

    public bool UpdaterRunning() => Process.GetProcessesByName("UnionWorld-Updater").Length > 0;
}
