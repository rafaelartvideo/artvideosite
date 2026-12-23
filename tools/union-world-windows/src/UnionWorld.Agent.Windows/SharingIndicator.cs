using System.Drawing;
using System.Windows.Forms;
using UnionWorld.Agent.Core.Live;

namespace UnionWorld.Agent.Windows;

/// <summary>Faixa sempre visível no canto da tela enquanto ela está sendo transmitida. Não rouba o foco e não pode ser ocultada pelo visualizador.</summary>
sealed class SharingIndicatorForm : Form
{
    readonly Label label = new() { ForeColor = Color.White, Font = new Font("Segoe UI", 9.5f, FontStyle.Regular), Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(10, 0, 10, 0) };
    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams
    {
        get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 /* NOACTIVATE */ | 0x80 /* TOOLWINDOW */ | 0x08 /* TOPMOST */; return cp; }
    }

    public SharingIndicatorForm()
    {
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(153, 27, 27); Size = new Size(430, 44); Controls.Add(label);
    }

    public void Set(string viewer, string notice)
    {
        label.Text = $"●  Tela em transmissão para {viewer}.  {notice}";
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        Location = new Point(area.Right - Width - 12, area.Bottom - Height - 12);
    }
}

public sealed class WinFormsSharingIndicator : ISharingIndicator
{
    readonly Control marshal;
    SharingIndicatorForm? form;
    public WinFormsSharingIndicator(Control marshal) => this.marshal = marshal;

    public void Show(string viewer, string notice) => Run(() =>
    {
        form ??= new SharingIndicatorForm();
        form.Set(viewer, notice);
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
