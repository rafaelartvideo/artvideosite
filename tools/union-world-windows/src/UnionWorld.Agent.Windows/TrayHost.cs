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
    readonly ToolStripMenuItem endLiveItem = new("Encerrar transmissão agora") { Visible = false };
    readonly Control marshal = new();
    Icon idleIcon = SystemIcons.Application, liveIcon = SystemIcons.Application;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);

    public Control Marshal => marshal;
    /// <summary>A pessoa pediu para encerrar a transmissão pelo menu.</summary>
    public event Action? EndLiveRequested;
    string statusText = "Union World";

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
        endLiveItem.Click += (_, _) => EndLiveRequested?.Invoke();
        menu.Items.Add(endLiveItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Sair do agente", null, (_, _) =>
        {
            if (MessageBox.Show("Encerrar o agente do Union World neste computador? Ele volta a iniciar no próximo login se o início automático estiver ativo.",
                "Union World", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes) requestExit();
        });
        idleIcon = LoadIcon(appFolder); liveIcon = Badge(idleIcon);
        icon = new NotifyIcon { Icon = idleIcon, Text = "Union World", ContextMenuStrip = menu, Visible = true };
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

    /// <summary>
    /// O mesmo ícone com um ponto vermelho: indicação local de sessão ativa que não depende da borda do Windows (ausente no DXGI, no GDI e
    /// na captura sem borda) nem do aviso na tela, que a empresa pode desativar.
    /// </summary>
    static Icon Badge(Icon source)
    {
        try
        {
            using var bitmap = new Bitmap(32, 32);
            using (var g = Graphics.FromImage(bitmap))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                using (var sized = new Icon(source, 32, 32)) g.DrawIcon(sized, new Rectangle(0, 0, 32, 32));
                g.FillEllipse(Brushes.White, 14, 14, 18, 18);
                g.FillEllipse(Brushes.Red, 16, 16, 14, 14);
            }
            var handle = bitmap.GetHicon();
            try { return (Icon)Icon.FromHandle(handle).Clone(); }
            finally { DestroyIcon(handle); }
        }
        catch (Exception e) when (e is System.Runtime.InteropServices.ExternalException or ArgumentException) { return SystemIcons.Warning; }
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
                statusText = "Union World — " + text;
                if (!endLiveItem.Visible) icon.Text = statusText.Substring(0, Math.Min(63, statusText.Length));
            });
        }
        catch (InvalidOperationException) { }
    }

    /// <summary>A sessão ativa fica sempre identificável aqui, em qualquer modo de aviso.</summary>
    public void SetLive(bool active, string? viewer, bool remoteSupport = false)
    {
        if (marshal.IsDisposed) return;
        try
        {
            marshal.BeginInvoke(() =>
            {
                var what = remoteSupport ? "Suporte remoto em andamento" : "Tela em transmissão";
                liveItem.Text = active ? $"{what} ({viewer})" : "Sem transmissão de tela";
                endLiveItem.Visible = active;
                icon.Icon = active ? liveIcon : idleIcon;
                var text = active ? "Union World — " + what.ToLowerInvariant() : statusText;
                icon.Text = text.Substring(0, Math.Min(63, text.Length));
            });
        }
        catch (InvalidOperationException) { }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { icon.Visible = false; icon.Dispose(); marshal.Dispose(); }
        base.Dispose(disposing);
    }
}
