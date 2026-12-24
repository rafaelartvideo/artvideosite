using System.Drawing;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>Executa uma ação numa thread STA própria (área de transferência e diálogos de arquivo do Windows exigem).</summary>
static class Sta
{
    public static T Run<T>(Func<T> action)
    {
        T? result = default; Exception? failure = null;
        var thread = new Thread(() => { try { result = action(); } catch (Exception e) { failure = e; } }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start(); thread.Join(TimeSpan.FromMinutes(5));
        if (failure is not null) throw new IOException("A ação no computador falhou: " + failure.GetType().Name, failure);
        return result!;
    }
}

/// <summary>Área de transferência: lida ou escrita somente quando o operador pede, nunca observada.</summary>
public sealed class WindowsClipboard : ILocalClipboard
{
    public string? GetText() => Sta.Run(() => Clipboard.ContainsText() ? Clipboard.GetText() : null);
    public void SetText(string text) => Sta.Run(() => { if (text.Length == 0) Clipboard.Clear(); else Clipboard.SetText(text); return true; });
}

/// <summary>Recebidos em Downloads\Union World, sem sobrescrever e marcados como vindos da internet; enviados só o que a pessoa escolher.</summary>
public sealed class WindowsFiles : ILocalFiles
{
    static readonly HashSet<string> Reserved = new(StringComparer.OrdinalIgnoreCase) { "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9" };
    readonly string folder;
    readonly Control marshal;
    readonly Action<string, string> notify;

    public WindowsFiles(Control marshal, Action<string, string>? notify = null, string? folder = null)
    {
        this.marshal = marshal; this.notify = notify ?? ((_, _) => { });
        this.folder = folder ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "Union World");
    }

    public static string Sanitize(string name)
    {
        var last = name.Replace('\\', '/').Split('/').LastOrDefault() ?? "";
        var invalid = Path.GetInvalidFileNameChars();
        var clean = new string(last.Select(c => invalid.Contains(c) || char.IsControl(c) || c is '\u202e' or '\u202d' or '\u200f' ? '_' : c).ToArray()).Trim().TrimEnd('.', ' ').TrimStart('.');
        if (clean.Length > 120) { var ext = Path.GetExtension(clean); if (ext.Length > 12) ext = ""; clean = clean[..(120 - ext.Length)] + ext; }
        if (clean.Length == 0 || Reserved.Contains(Path.GetFileNameWithoutExtension(clean))) clean = "arquivo_" + clean;
        return clean;
    }

    public (Stream Content, string SavedName, Action Discard) Create(string suggestedName)
    {
        Directory.CreateDirectory(folder);
        var name = Sanitize(suggestedName);
        var stem = Path.GetFileNameWithoutExtension(name); var extension = Path.GetExtension(name);
        for (var i = 2; File.Exists(Path.Combine(folder, name)) || File.Exists(Path.Combine(folder, name + ".uwpart")); i++) name = $"{stem} ({i}){extension}";
        var part = Path.Combine(folder, name + ".uwpart");
        var stream = new FileStream(part, FileMode.CreateNew, FileAccess.Write);
        return (stream, name, () => { if (File.Exists(part)) File.Delete(part); });
    }

    public void Saved(string savedName)
    {
        var path = Path.Combine(folder, savedName);
        File.Move(path + ".uwpart", path);
        // Marca da Web: o Windows avisa antes de executar algo que veio de fora. O arquivo nunca é aberto pelo aplicativo.
        try { File.WriteAllText(path + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n"); } catch (Exception e) when (e is IOException or UnauthorizedAccessException or NotSupportedException) { }
        notify("Arquivo recebido no suporte", $"{savedName} foi salvo em Downloads\\Union World.");
    }

    public Task<LocalFile?> PickAsync(string viewer, CancellationToken ct) => Task.Run(() => Sta.Run(() =>
    {
        using var owner = new Form { TopMost = true, ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, Size = new Size(1, 1), Opacity = 0, StartPosition = FormStartPosition.CenterScreen };
        using var dialog = new OpenFileDialog { Title = "Union World — escolha o arquivo para enviar ao suporte", CheckFileExists = true, Multiselect = false };
        owner.Show();
        using var registration = ct.Register(() => { try { owner.BeginInvoke(owner.Close); } catch (InvalidOperationException) { } });
        var chosen = dialog.ShowDialog(owner) == DialogResult.OK && !ct.IsCancellationRequested ? dialog.FileName : null;
        return chosen is null ? null : new LocalFile(Path.GetFileName(chosen), new FileStream(chosen, FileMode.Open, FileAccess.Read, FileShare.Read));
    }), ct);
}

/// <summary>Pergunta, na tela do computador, se a pessoa aceita o suporte remoto. "Recusar" é o padrão e a falta de resposta recusa.</summary>
public sealed class WinFormsConsentPrompt : IConsentPrompt
{
    readonly Control marshal;
    public WinFormsConsentPrompt(Control marshal) => this.marshal = marshal;

    public static string Describe(SupportGrants g)
    {
        var items = new List<string> { "ver a sua tela" };
        if (g.Input) items.Add("controlar o mouse e o teclado");
        if (g.Clipboard) items.Add("enviar e pedir texto da área de transferência");
        if (g.FilesSend) items.Add("enviar arquivos para Downloads\\Union World");
        if (g.FilesReceive) items.Add("pedir que você escolha arquivos para enviar");
        return "• " + string.Join("\r\n• ", items);
    }

    public Task<bool> AskAsync(string viewer, SupportGrants requested, TimeSpan timeout, CancellationToken ct)
    {
        var answer = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            marshal.BeginInvoke(() =>
            {
                var form = new Form
                {
                    Text = "Union World — pedido de suporte remoto", FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false,
                    StartPosition = FormStartPosition.CenterScreen, TopMost = true, ClientSize = new Size(460, 270), Font = new Font("Segoe UI", 9.75f), AutoScaleMode = AutoScaleMode.Dpi,
                };
                var text = new Label { Left = 20, Top = 16, Width = 420, Height = 172, Text = $"{viewer} pede para dar suporte neste computador e poderá:\r\n\r\n{Describe(requested)}\r\n\r\nVocê pode encerrar a qualquer momento pelo aviso na tela ou pelo ícone do Union World." };
                var countdown = new Label { Left = 20, Top = 226, Width = 180, ForeColor = SystemColors.GrayText };
                var allow = new Button { Text = "Permitir", Left = 224, Top = 218, Width = 104, Height = 32, Enabled = false };
                var deny = new Button { Text = "Recusar", Left = 336, Top = 218, Width = 104, Height = 32 };
                form.Controls.AddRange(new Control[] { text, countdown, allow, deny });
                form.AcceptButton = deny; form.CancelButton = deny;
                var left = (int)timeout.TotalSeconds;
                var timer = new System.Windows.Forms.Timer { Interval = 1000 };
                void Finish(bool result) { if (!answer.TrySetResult(result)) return; timer.Stop(); timer.Dispose(); form.Close(); form.Dispose(); }
                countdown.Text = $"Recusa automática em {left} s";
                var elapsed = 0;
                timer.Tick += (_, _) => { if (++elapsed >= 2) allow.Enabled = true; countdown.Text = $"Recusa automática em {Math.Max(0, --left)} s"; if (left <= 0) Finish(false); };
                allow.Click += (_, _) => Finish(true);
                deny.Click += (_, _) => Finish(false);
                form.FormClosed += (_, _) => Finish(false);
                ct.Register(() => { try { marshal.BeginInvoke(() => Finish(false)); } catch (InvalidOperationException) { answer.TrySetResult(false); } });
                timer.Start();
                form.Show(); form.Activate(); deny.Focus();
                System.Media.SystemSounds.Asterisk.Play();
            });
        }
        catch (InvalidOperationException) { answer.TrySetResult(false); }
        return answer.Task;
    }
}
