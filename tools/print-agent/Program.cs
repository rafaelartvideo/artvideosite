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

static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new AgentForm());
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
    readonly CancellationTokenSource stopWorkers=new();
    readonly Label remoteStatus=new(){Dock=DockStyle.Top,Height=48,Text="Servidor da empresa: não configurado."};
    string? chosenPrinter;
    volatile bool printingEnabled;
    WebApplication? app;

    public AgentForm()
    {
        Text = "Union World · Agente de impressão";
        Width = 540; Height = 355; StartPosition = FormStartPosition.CenterScreen;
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
        panel.Controls.Add(remoteStatus);
        panel.Controls.Add(status);
        panel.Controls.Add(enabled);
        panel.Controls.Add(copy);
        panel.Controls.Add(key);
        panel.Controls.Add(new Label { Dock = DockStyle.Top, Text = "Chave temporária desta sessão", Height = 24 });
        panel.Controls.Add(printers);
        panel.Controls.Add(new Label { Dock = DockStyle.Top, Text = "Impressora local (driver Windows)", Height = 24 });
        Controls.Add(panel);
        Shown += async (_, _) => { try { await StartAgent(); status.Text = "Agente conectado em 127.0.0.1:" + Port + ". Autorize a impressão e cole a chave no CRM."; } catch (Exception e) { status.Text = "Não foi possível iniciar o serviço: " + e.Message; } };
        Shown += (_,_)=>StartRemoteWorkers();
        FormClosed += (_, _) => { stopWorkers.Cancel(); printingEnabled = false; if (app is not null) { _ = app.StopAsync(); } };
    }

    void StartRemoteWorkers()
    {
        // Configuração local, fora do diretório público, com acesso apenas ao usuário Windows.
        var file=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"UnionWorld","PrintAgent","server.json");
        if(!File.Exists(file))return;
        try {
            var cfg=JsonSerializer.Deserialize<RemoteConfig>(File.ReadAllText(file),new JsonSerializerOptions(JsonSerializerDefaults.Web));
            if(cfg?.Sources is null||cfg.Sources.Length<1||cfg.Sources.Length>2||cfg.Sources.Select(x=>x.Kind).Distinct().Count()!=cfg.Sources.Length)throw new InvalidOperationException();
            var workers=cfg.Sources.Select(source=>new RemotePrintWorker(source,message=>{
                if(!IsDisposed&&IsHandleCreated)BeginInvoke(new Action(()=>remoteStatus.Text=message));
            },gate)).ToArray();
            remoteStatus.Text="Servidor da empresa: iniciando conexões privadas.";
            foreach(var worker in workers)_=Task.Run(()=>worker.Run(stopWorkers.Token));
        }catch{remoteStatus.Text="Servidor: configuração inválida. Confira server.json.";}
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
            if (!Authorized(context)) { context.Response.StatusCode = 401; return; }
            await next();
        });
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
        document.DefaultPageSettings.PaperSize = new PaperSize("Union World", paperWidth, paperHeight);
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
