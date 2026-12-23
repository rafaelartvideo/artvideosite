using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using UnionWorld.Agent.Core;

namespace UnionWorld.Agent.Windows;

/// <summary>Ícone na bandeja com o estado do agente. Roda na sessão do usuário; o menu abre o aplicativo e permite encerrar o agente.</summary>
public sealed class TrayHost : ApplicationContext
{
    readonly NotifyIcon icon;
    readonly ToolStripMenuItem statusItem = new("Iniciando…") { Enabled = false };
    readonly ToolStripMenuItem liveItem = new("Sem transmissão de tela") { Enabled = false };
    readonly Control marshal = new();

    public Control Marshal => marshal;

    public TrayHost(string appFolder, Action requestExit)
    {
        marshal.CreateControl(); _ = marshal.Handle;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Abrir Union World", null, (_, _) =>
        {
            var exe = Path.Combine(appFolder, "UnionWorld.exe");
            if (File.Exists(exe)) Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(statusItem); menu.Items.Add(liveItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Sair do agente", null, (_, _) =>
        {
            if (MessageBox.Show("Encerrar o agente do Union World neste computador? Ele volta a iniciar no próximo login se o início automático estiver ativo.",
                "Union World", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes) requestExit();
        });
        icon = new NotifyIcon { Icon = LoadIcon(appFolder), Text = "Union World", ContextMenuStrip = menu, Visible = true };
    }

    static Icon LoadIcon(string appFolder)
    {
        try
        {
            var exe = Path.Combine(appFolder, "UnionWorld.exe");
            if (File.Exists(exe) && Icon.ExtractAssociatedIcon(exe) is { } extracted) return extracted;
            if (Icon.ExtractAssociatedIcon(Environment.ProcessPath!) is { } own) return own;
        }
        catch (Exception) { }
        return SystemIcons.Application;
    }

    public void SetStatus(AgentStatus status)
    {
        if (marshal.IsDisposed) return;
        try
        {
            marshal.BeginInvoke(() =>
            {
                var text = status.State switch
                {
                    "online" => "Conectado", "offline" => "Sem conexão", "auth-error" => "Erro de autorização", "revoked" => "Desvinculado", "unlinked" => "Não vinculado", _ => status.State,
                };
                statusItem.Text = "Estado: " + text;
                icon.Text = ("Union World — " + text).Substring(0, Math.Min(63, ("Union World — " + text).Length));
            });
        }
        catch (InvalidOperationException) { }
    }

    public void SetLive(bool active, string? viewer)
    {
        if (marshal.IsDisposed) return;
        try { marshal.BeginInvoke(() => liveItem.Text = active ? $"Tela em transmissão ({viewer})" : "Sem transmissão de tela"); } catch (InvalidOperationException) { }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { icon.Visible = false; icon.Dispose(); marshal.Dispose(); }
        base.Dispose(disposing);
    }
}
