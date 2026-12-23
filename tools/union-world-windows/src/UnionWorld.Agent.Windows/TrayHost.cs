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
    readonly ToolStripMenuItem installItem = new("Instalar atualização") { Visible = false };
    readonly Control marshal = new();

    public Control Marshal => marshal;

    public TrayHost(string appFolder, Action requestExit, Action? checkUpdates = null, Action? installUpdate = null)
    {
        marshal.CreateControl(); _ = marshal.Handle;
        var menu = new ContextMenuStrip();
        void OpenApp(string? page)
        {
            var exe = Path.Combine(appFolder, "UnionWorld.exe");
            if (File.Exists(exe)) Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, Arguments = page is null ? "" : "--page " + page });
        }
        menu.Items.Add("Abrir Union World", null, (_, _) => OpenApp(null));
        menu.Items.Add("Atualizações…", null, (_, _) => OpenApp("updates"));
        menu.Items.Add("Verificar atualizações agora", null, (_, _) => checkUpdates?.Invoke());
        installItem.Click += (_, _) => installUpdate?.Invoke();
        menu.Items.Add(installItem);
        menu.Items.Add("Configurações…", null, (_, _) => OpenApp("settings"));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(statusItem); menu.Items.Add(liveItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Sair do agente", null, (_, _) =>
        {
            if (MessageBox.Show("Encerrar o agente do Union World neste computador? Ele volta a iniciar no próximo login se o início automático estiver ativo.",
                "Union World", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes) requestExit();
        });
        icon = new NotifyIcon { Icon = LoadIcon(appFolder), Text = "Union World", ContextMenuStrip = menu, Visible = true };
        icon.DoubleClick += (_, _) => OpenApp(null);
    }

    /// <summary>Notificação nativa do Windows (central de ações). Texto curto, sem dados pessoais.</summary>
    public void Notify(string title, string text)
    {
        if (marshal.IsDisposed) return;
        try { marshal.BeginInvoke(() => { icon.BalloonTipTitle = title; icon.BalloonTipText = text; icon.BalloonTipIcon = ToolTipIcon.Info; icon.ShowBalloonTip(8000); }); } catch (InvalidOperationException) { }
    }

    /// <summary>Mostra "Instalar atualização" no menu somente quando há versão baixada aguardando confirmação.</summary>
    public void SetInstallPending(bool pending, string? version)
    {
        if (marshal.IsDisposed) return;
        try { marshal.BeginInvoke(() => { installItem.Visible = pending; installItem.Text = version is null ? "Instalar atualização" : $"Instalar a versão {version}"; }); } catch (InvalidOperationException) { }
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
