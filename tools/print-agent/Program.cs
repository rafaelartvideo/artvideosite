using System.Drawing;
using System.Drawing.Printing;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Hosting;

namespace UnionWorld.PrintAgent;

record PrintRequest(double WidthMm, double HeightMm, string[] Pages);
record LocalStation(string ServerId,string? Printer);

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if(args.Length>0&&args[0]=="--apply-update"){UpdateManager.ApplyAfterExit(args);return;}
        bool background=args.Length==1&&args[0]=="--background";
        if(args.Length>0&&!background)return;
        using var instance=new Mutex(true,@"Local\UnionWorld.PrintAgent",out bool first);
        if(!first){if(!background)MessageBox.Show("O Union Print Agent já está em execução. Abra pelo ícone ao lado do relógio.","Union Print Agent");return;}
        Application.Run(new AgentForm(background));
    }
}

sealed class AgentForm : Form
{
    const string Origin = "https://unionworld.com.br";
    const int Port = 17631;
    readonly string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
    readonly ComboBox printers = new() { Dock = DockStyle.Top, DropDownStyle = ComboBoxStyle.DropDownList };
    readonly TextBox key = new() { Dock = DockStyle.Top, ReadOnly = true };
    readonly Label status = new() { Dock = DockStyle.Top, Height = 52, Text = "Iniciando serviço local..." };
    readonly CheckBox enabled = new() { Dock = DockStyle.Top, Text = "Autorizar impressão direta nesta sessão", Checked = false };
    readonly SemaphoreSlim gate = new(1, 1);
    CancellationTokenSource stopWorkers=new();
    readonly List<Task> remoteTasks=new();
    readonly NotifyIcon tray=new(){Icon=SystemIcons.Application,Text="Union Print Agent"};
    bool allowExit, reloading, updating, configuring;
    int generation;
    readonly Label remoteStatus=new(){Dock=DockStyle.Top,Height=48,Text="Servidor da empresa: não configurado."};
    string? chosenPrinter;
    LocalStation? localStation;
    volatile bool printingEnabled;
    WebApplication? app;

    public AgentForm(bool background=false)
    {
        Text = "Union World · Agente de impressão";
        Width = 570; Height = 535; StartPosition = FormStartPosition.CenterScreen;
        var panel = new Panel { Dock = DockStyle.Fill, Padding = new Padding(18) };
        var copy = new Button { Dock = DockStyle.Top, Text = "Copiar chave de pareamento", Height = 36 };
        copy.Click += (_, _) => Clipboard.SetText(token);
        key.Text = token;
        foreach (string printer in PrinterSettings.InstalledPrinters) printers.Items.Add(printer);
        var defaultPrinter = new PrinterSettings().PrinterName;
        if (printers.Items.Contains(defaultPrinter)) printers.SelectedItem = defaultPrinter;
        else if (printers.Items.Count > 0) printers.SelectedIndex = 0;
        chosenPrinter = printers.SelectedItem as string;
        printers.SelectedIndexChanged += (_, _) => Volatile.Write(ref chosenPrinter, printers.SelectedItem as string);
        enabled.CheckedChanged += (_, _) => printingEnabled = enabled.Checked;
        var configure=new Button { Dock=DockStyle.Top,Text="Configurar servidor da empresa",Height=38 };
        configure.Click+=async(_,_)=>{
            if(reloading||updating||configuring)return;
            configuring=true;configure.Enabled=false;
            try{
                using var dialog=new ServerConfigurationForm();
                if(dialog.ShowDialog(this)==DialogResult.OK)await ReloadRemoteWorkers();
            }catch(Exception){remoteStatus.Text="Não foi possível aplicar a configuração. Abra Configurar servidor e tente novamente.";}
            finally{configuring=false;configure.Enabled=true;}
        };
        var update=new Button{Dock=DockStyle.Bottom,Text="Verificar atualizações · "+UpdateManager.CurrentVersion.ToString(3),Height=36};
        var progressBar=new ProgressBar{Dock=DockStyle.Bottom,Height=14,Minimum=0,Maximum=100,Style=ProgressBarStyle.Continuous,Visible=false};
        var updateStatus=new Label{Dock=DockStyle.Bottom,Height=28,TextAlign=ContentAlignment.MiddleLeft,Visible=false};
        var footer=new Panel{Dock=DockStyle.Bottom,Height=90,Padding=new Padding(0,6,0,0)};
        footer.Controls.Add(update);footer.Controls.Add(progressBar);footer.Controls.Add(updateStatus);
        bool handedOff=false;
        update.Click+=async(_,_)=>{
            if(configuring||reloading||updating)return;
            update.Enabled=false;configure.Enabled=false;bool locked=false;updating=true;
            string? path=null;
            updateStatus.Visible=true;progressBar.Visible=true;progressBar.Value=0;
            try{
                updateStatus.Text="Verificando atualizações...";
                progressBar.Style=ProgressBarStyle.Marquee;
                var build=await UpdateManager.FindNewerAsync();
                progressBar.Style=ProgressBarStyle.Continuous;
                if(build==null){updateStatus.Text="Você já está na versão mais recente.";progressBar.Visible=false;return;}
                if(MessageBox.Show(this,"Versão "+build.Version.ToString(3)+" disponível. Baixar e atualizar? O agente será reiniciado; a configuração será preservada.","Union Print Agent",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK){updateStatus.Visible=false;progressBar.Visible=false;return;}
                update.Text="Atualizando...";
                path=await UpdateManager.DownloadVerifiedAsync(build,new Progress<DownloadProgress>(p=>{
                    if(updating&&!handedOff){progressBar.Value=Math.Clamp(p.Percent,0,100);updateStatus.Text=p.Status+" · "+p.Percent+"%";}
                }));
                if(!await gate.WaitAsync(0)){updateStatus.Text="Impressão em andamento. Tente novamente.";progressBar.Visible=false;return;}
                locked=true;
                updateStatus.Text="Aplicando atualização e reiniciando...";progressBar.Value=100;
                UpdateManager.StartInstaller(path,build);
                handedOff=true;allowExit=true;stopWorkers.Cancel();printingEnabled=false;Close();
            }catch(Exception e){
                updateStatus.Text="Falha ao atualizar. Tente novamente.";progressBar.Visible=false;
                string detail=e is not InvalidDataException && (e is IOException || e is System.Net.Http.HttpRequestException || e is OperationCanceledException)
                    ?"A conexão foi interrompida. Confira a internet e tente novamente. Nenhum arquivo incompleto foi instalado."
                    :e.Message;
                MessageBox.Show(this,detail+"\n\nSe persistir, baixe o pacote pela Central de impressão.","Falha na atualização",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            }
            finally{
                updating=false;
                if(!handedOff){
                    if(locked)gate.Release();
                    if(path!=null){try{File.Delete(path);}catch{}}
                    progressBar.Style=ProgressBarStyle.Continuous;update.Enabled=true;configure.Enabled=true;update.Text="Verificar atualizações · "+UpdateManager.CurrentVersion.ToString(3);
                }
            }
        };
        var startup=new CheckBox{Dock=DockStyle.Top,Height=30,Text="Iniciar automaticamente com o Windows",Checked=StartupPreference.Enabled,Enabled=StartupPreference.IsInstalled};
        bool syncingStartup=false;
        startup.CheckedChanged+=(_,_)=>{
            if(syncingStartup)return;
            try{StartupPreference.SetEnabled(startup.Checked);}
            catch(Exception ex){MessageBox.Show(this,"Não foi possível alterar a inicialização: "+ex.Message,"Union Print Agent",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
            finally{syncingStartup=true;startup.Checked=StartupPreference.Enabled;syncingStartup=false;}
        };
        panel.Controls.Add(footer);
        panel.Controls.Add(startup);
        panel.Controls.Add(remoteStatus);
        panel.Controls.Add(configure);
        panel.Controls.Add(status);
        panel.Controls.Add(enabled);
        panel.Controls.Add(copy);
        panel.Controls.Add(key);
        panel.Controls.Add(new Label { Dock = DockStyle.Top, Text = "Chave temporária desta sessão", Height = 24 });
        panel.Controls.Add(printers);
        panel.Controls.Add(new Label { Dock = DockStyle.Top, Text = "Impressora local (driver Windows)", Height = 24 });
        Controls.Add(panel);
        var menu=new ContextMenuStrip();
        menu.Items.Add("Abrir Union Print Agent",null,(_,_)=>ShowWindow());
        menu.Items.Add("Configurar servidor",null,(_,_)=>{ShowWindow();configure.PerformClick();});
        menu.Items.Add("Verificar atualizações",null,(_,_)=>{ShowWindow();update.PerformClick();});
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Sair do agente",null,async(_,_)=>await ExitAgent());
        tray.ContextMenuStrip=menu;tray.DoubleClick+=(_,_)=>ShowWindow();tray.Visible=true;
        Resize+=(_,_)=>{if(WindowState==FormWindowState.Minimized)HideWindow();};
        FormClosing+=(_,e)=>{if(!allowExit&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;HideWindow();}};
        Shown += async (_, _) => { try { await StartAgent(); status.Text = "Agente conectado em 127.0.0.1:" + Port + ". Autorize a impressão e cole a chave no CRM."; } catch (Exception e) { status.Text = "Não foi possível iniciar o serviço: " + e.Message; } };
        Shown += (_,_)=>{
            StartRemoteWorkers();
            // Upgrade existing startup shortcut in place, preserving opt-out.
            try{if(StartupPreference.IsInstalled&&StartupPreference.Enabled)StartupPreference.SetEnabled(true);}catch{}
            if(background)HideWindow();
        };
        FormClosed += (_, _) => { stopWorkers.Cancel(); printingEnabled = false; tray.Visible=false;tray.Dispose(); if (app is not null) { _ = app.StopAsync(); } };
    }

    void ShowWindow(){Show();ShowInTaskbar=true;WindowState=FormWindowState.Normal;Activate();}
    void HideWindow(){Hide();ShowInTaskbar=false;}

    async Task ExitAgent()
    {
        if(updating||configuring||reloading){ShowWindow();MessageBox.Show(this,"Conclua a operação atual antes de sair.","Union Print Agent");return;}
        ShowWindow();
        if(MessageBox.Show(this,"Encerrar o servidor de impressão? As impressões remotas ficarão indisponíveis.","Union Print Agent",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
        if(!await gate.WaitAsync(0)){MessageBox.Show(this,"Existe uma impressão em andamento. Tente novamente após concluir.","Union Print Agent");return;}
        allowExit=true;printingEnabled=false;stopWorkers.Cancel();Close();
    }

    async Task ReloadRemoteWorkers()
    {
        if(reloading)return;
        reloading=true;
        remoteStatus.Text="Aplicando configuração do servidor...";
        // Do not cancel an acknowledgement while a print job owns the shared gate.
        await gate.WaitAsync();
        try{
            generation++;
            stopWorkers.Cancel();
            try{await Task.WhenAll(remoteTasks);}catch(OperationCanceledException){}
            remoteTasks.Clear();
            stopWorkers.Dispose();stopWorkers=new CancellationTokenSource();
            StartRemoteWorkers();
        }finally{gate.Release();reloading=false;}
    }

    void StartRemoteWorkers()
    {
        try {
            Volatile.Write(ref localStation,null);
            var cfg=ServerConfigStore.Read();
            if(cfg==null){remoteStatus.Text="Servidor da empresa: não configurado.";return;}
            int currentGeneration=generation;
            var workerToken=stopWorkers.Token;
            if(cfg.Sources is null||cfg.Sources.Length<1||cfg.Sources.Length>2||cfg.Sources.Select(x=>x.Kind).Distinct().Count()!=cfg.Sources.Length)throw new InvalidOperationException();
            var states=new Dictionary<string,string>();
            void Report(string kind,string message){
                if(!IsDisposed&&IsHandleCreated)BeginInvoke(new Action(()=>{
                    if(currentGeneration!=generation||IsDisposed)return;
                    states[kind]=message;remoteStatus.Text=string.Join(Environment.NewLine,states.OrderBy(x=>x.Key).Select(x=>x.Value));
                }));
            }
            foreach(var source in cfg.Sources){
                if(!source.Enabled){Report(source.Kind,source.Kind+": desativado.");continue;}
                try{
                    var worker=new RemotePrintWorker(source,message=>Report(source.Kind,message),gate);
                    Report(source.Kind,source.Kind+": iniciando conexão privada.");
                    if(source.Kind=="crm"&&Guid.TryParse(source.ServerId,out var stationId)){
                        var installed=PrinterSettings.InstalledPrinters.Cast<string>().Where(p=>(source.AllowedPrinters??Array.Empty<string>()).Contains(p,StringComparer.Ordinal)).ToArray();
                        var defaultName=new PrinterSettings().PrinterName;
                        var preferred=installed.Contains(defaultName,StringComparer.Ordinal)?defaultName:installed.Length==1?installed[0]:null;
                        Volatile.Write(ref localStation,new LocalStation(stationId.ToString(),preferred));
                    }
                    remoteTasks.Add(Task.Run(()=>worker.Run(workerToken)));
                }catch{Report(source.Kind,source.Kind+": configuração inválida; as outras fontes continuam.");}
            }
        }catch{remoteStatus.Text="Servidor: configuração inválida. Abra Configurar servidor.";}
    }

    bool Authorized(HttpContext context)
    {
        var supplied = context.Request.Headers["X-Union-Print-Key"].ToString();
        return supplied.Length == token.Length &&
            CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(supplied), Encoding.ASCII.GetBytes(token));
    }

    async Task StartAgent()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o => {
            o.Listen(IPAddress.Loopback, Port);
            o.Limits.MaxRequestBodySize = 24 * 1024 * 1024;
            o.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(10);
        });
        app = builder.Build();
        app.Use(async (context, next) => {
            if (context.Request.Headers.Origin.ToString() != Origin ||
                context.Connection.RemoteIpAddress is null || !IPAddress.IsLoopback(context.Connection.RemoteIpAddress)) {
                context.Response.StatusCode = 403; return;
            }
            context.Response.Headers["Access-Control-Allow-Origin"] = Origin;
            context.Response.Headers["Vary"] = "Origin";
            context.Response.Headers["Cache-Control"] = "no-store";
            if (HttpMethods.IsOptions(context.Request.Method)) {
                context.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
                context.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-Union-Print-Key";
                context.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
                context.Response.StatusCode = 204; return;
            }
            // Read-only routing hint for the exact CRM origin on loopback. Never expose credentials.
            if (HttpMethods.IsGet(context.Request.Method) && context.Request.Path == "/station") { await next(); return; }
            if (!Authorized(context)) { context.Response.StatusCode = 401; return; }
            await next();
        });
        app.MapGet("/station", () => Results.Json(Volatile.Read(ref localStation)));
        app.MapGet("/status", () => Results.Json(new { ready = printingEnabled && !string.IsNullOrWhiteSpace(Volatile.Read(ref chosenPrinter)), printer = Volatile.Read(ref chosenPrinter) }));
        app.MapPost("/print", async (PrintRequest request) => {
            var printer = Volatile.Read(ref chosenPrinter);
            if (!printingEnabled || string.IsNullOrWhiteSpace(printer)) return Results.Conflict(new { error = "Autorize a impressão e escolha uma impressora no agente." });
            if (!double.IsFinite(request.WidthMm) || !double.IsFinite(request.HeightMm) || request.WidthMm < 10 || request.WidthMm > 210 ||
                request.HeightMm < 10 || request.HeightMm > 297 || request.Pages is null || request.Pages.Length < 1 || request.Pages.Length > 100)
                return Results.BadRequest(new { error = "Dimensões ou quantidade de páginas inválidas." });
            if (!await gate.WaitAsync(0)) return Results.Conflict(new { error = "Existe uma impressão em andamento." });
            try {
                var bytes = ValidatePages(request.Pages);
                if (!printingEnabled) return Results.Conflict(new { error = "A autorização foi desativada." });
                await Task.Run(() => Print(printer, request.WidthMm, request.HeightMm, bytes));
                return Results.Json(new { submitted = true, printer, pages = bytes.Count });
            } catch (Exception) { return Results.Json(new { error = "Falha ao enviar ao spooler. Confira a impressora e não repita automaticamente." }, statusCode: 500); }
            finally { gate.Release(); }
        });
        await app.StartAsync();
    }

    internal static List<byte[]> ValidatePages(string[] pages)
    {
        if(pages.Length<1||pages.Length>100)throw new InvalidOperationException("Quantidade inválida");
        var result=new List<byte[]>();
        foreach(var page in pages){
            if(page is null||page.Length>3_000_000)throw new InvalidOperationException("Imagem inválida");
            var data=Convert.FromBase64String(page);
            if(data.Length<24||!data.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10}))throw new InvalidOperationException("Somente PNG");
            var w=System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(16,4));
            var h=System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(20,4));
            if(w<1||h<1||w>3000||h>3500||(long)w*h>9_000_000)throw new InvalidOperationException("Resolução inválida");
            result.Add(data);
        }
        return result;
    }

    internal static void Print(string printer, double width, double height, List<byte[]> pages)
    {
        using var document = new PrintDocument();
        document.PrinterSettings.PrinterName = printer;
        if (!document.PrinterSettings.IsValid) throw new InvalidOperationException("Impressora indisponível");
        document.PrinterSettings.Copies = 1;
        document.DocumentName = "Union World – Etiquetas";
        document.PrintController = new StandardPrintController();
        document.DefaultPageSettings.Margins = new Margins(0,0,0,0);
        int paperWidth = (int)Math.Round(width / 25.4 * 100), paperHeight = (int)Math.Round(height / 25.4 * 100);
        // Reuse the driver's own form (including its RawKind), rather than replacing
        // an already registered label form with DMPAPER_USER on every job.
        var registered = document.PrinterSettings.PaperSizes.Cast<PaperSize>()
            .Where(p => Math.Abs(p.Width-paperWidth)<=1 && Math.Abs(p.Height-paperHeight)<=1)
            .OrderBy(p => Math.Abs(p.Width-paperWidth)+Math.Abs(p.Height-paperHeight))
            .ThenBy(p => p.RawKind==document.PrinterSettings.DefaultPageSettings.PaperSize.RawKind?0:1)
            .FirstOrDefault();
        var requestedPaper = registered ?? new PaperSize("Union World", paperWidth, paperHeight);
        document.DefaultPageSettings.PaperSize = requestedPaper;
        document.QueryPageSettings += (_, e) => {
            e.PageSettings.PaperSize = requestedPaper;
            e.PageSettings.Landscape = false;
            e.PageSettings.Margins = new Margins(0,0,0,0);
        };
        document.DefaultPageSettings.Landscape = false;
        int index = 0;
        document.PrintPage += (_, e) => {
            using var stream = new MemoryStream(pages[index]);
            using var image = Image.FromStream(stream, false, true);
            var graphics = e.Graphics ?? throw new InvalidOperationException("Sem contexto de impressão");
            graphics.PageUnit = GraphicsUnit.Display;
            graphics.TranslateTransform(-e.PageSettings.HardMarginX, -e.PageSettings.HardMarginY);
            graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
            graphics.DrawImage(image, new RectangleF(0, 0, (float)(width/25.4*100), (float)(height/25.4*100)));
            e.HasMorePages = ++index < pages.Count;
        };
        document.Print();
    }
}
