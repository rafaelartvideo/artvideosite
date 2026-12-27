using System.Drawing;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>
/// Aviso no canto da tela durante a transmissão. Não rouba o foco. No modo completo mostra a mensagem da empresa; no discreto, só um selo
/// pequeno. Os dois têm "Encerrar": a pessoa no computador sempre pode terminar a sessão.
/// </summary>
sealed class SharingIndicatorForm : Form
{
    readonly Label label = new() { ForeColor = Color.White, Font = new Font("Segoe UI", 9.5f), Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(10, 0, 6, 0), AutoEllipsis = true };
    readonly Button end = new() { Text = "Encerrar", Dock = DockStyle.Right, Width = 82, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, Font = new Font("Segoe UI", 9f, FontStyle.Bold), Cursor = Cursors.Hand, TabStop = false };
    public event Action? EndRequested;
    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams
    {
        get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 /* NOACTIVATE */ | 0x80 /* TOOLWINDOW */ | 0x08 /* TOPMOST */; return cp; }
    }

    public SharingIndicatorForm()
    {
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual; AutoScaleMode = AutoScaleMode.Dpi;
        BackColor = Color.FromArgb(153, 27, 27);
        end.FlatAppearance.BorderColor = Color.FromArgb(248, 113, 113);
        end.Click += (_, _) => EndRequested?.Invoke();
        Controls.Add(label); Controls.Add(end);
    }

    public void Set(string viewer, string notice, NoticeMode mode, bool remoteControl)
    {
        var scale = DeviceDpi / 96f;
        var full = mode == NoticeMode.Full;
        label.Text = full
            ? remoteControl ? $"●  Suporte remoto de {viewer}: esta pessoa pode ver e controlar este computador.  {notice}" : $"●  Tela em transmissão para {viewer}.  {notice}"
            : remoteControl ? "●  Suporte remoto" : "●  Transmitindo";
        Size = full ? new Size((int)(520 * scale), (int)((remoteControl ? 60 : 48) * scale)) : new Size((int)(230 * scale), (int)(30 * scale));
        end.Width = (int)(82 * scale);
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        Location = new Point(area.Right - Width - 12, area.Bottom - Height - 12);
    }
}

public sealed class WinFormsSharingIndicator : ISharingIndicator
{
    readonly Control marshal;
    SharingIndicatorForm? form;
    public event Action? EndRequested;
    public WinFormsSharingIndicator(Control marshal) => this.marshal = marshal;

    public void Show(string viewer, string notice, NoticeMode mode = NoticeMode.Full, bool remoteControl = false) => Run(() =>
    {
        // Modo desativado: sem aviso na tela; a sessão continua visível na bandeja e no aplicativo, com a opção de encerrar.
        if (mode == NoticeMode.Off && !remoteControl) { form?.Hide(); return; }
        if (form is null) { form = new SharingIndicatorForm(); form.EndRequested += () => EndRequested?.Invoke(); }
        _ = form.Handle; // o DPI só é conhecido com a janela criada
        form.Set(viewer, notice, mode, remoteControl);
        if (!form.Visible) form.Show();
    });

    public void Hide() => Run(() => { form?.Hide(); });

    void Run(Action action)
    {
        if (marshal.IsDisposed) return;
        if (marshal.InvokeRequired) { try { marshal.BeginInvoke(action); } catch (InvalidOperationException) { } }
        else action();
    }
}
