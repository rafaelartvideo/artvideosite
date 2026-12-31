using System.Drawing;
using System.Drawing.Printing;
using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Health;

namespace UnionWorld.Agent;

// Only a read-only routing hint is exposed on loopback. Every job is obtained
// through the authenticated workstation RPC, never through an HTTP print endpoint.
internal sealed class UnifiedPrintWorker(IDeviceGateway api, AppPaths paths, Action<string> log, HealthMonitor? health = null, int port = 17631)
{
    void Health(string state, string? reason = null) => health?.Report(AgentServices.Print, state, reason);
    /// <summary>Espera inicial após uma falha; dobra até 2 minutos.</summary>
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromSeconds(5);
    public TimeSpan PollInterval { get; init; } = TimeSpan.FromSeconds(45);
    /// <summary>Impressoras instaladas no Windows; os testes fixam a lista para não depender da máquina.</summary>
    public Func<IEnumerable<string>> InstalledPrinters { get; init; } = () => PrinterSettings.InstalledPrinters.Cast<string>();
    const string Origin = "https://unionworld.com.br";
    sealed record Station(string ServerId, string? Printer);
    Station? station;
    readonly SemaphoreSlim wake = new(0, 1);
    public void Wake() { try { wake.Release(); } catch (SemaphoreFullException) { } }
    string[] printers = [];
    string StatusPath => Path.Combine(paths.Root, "print-status.json");
    static bool IsPhysical(string name) => !new[] { "Microsoft Print to PDF", "Microsoft XPS Document Writer", "Fax", "OneNote", "PDF" }.Any(x => name.Contains(x, StringComparison.OrdinalIgnoreCase));
    void Publish(string status)
    {
        try
        {
            var json = new JsonObject { ["status"] = status, ["serverId"] = Volatile.Read(ref station)?.ServerId,
                ["printers"] = new JsonArray(printers.Select(x => (JsonNode?)JsonValue.Create(x)).ToArray()), ["at"] = DateTimeOffset.UtcNow.ToString("O") };
            var temp = StatusPath + ".tmp";
            File.WriteAllText(temp, json.ToJsonString()); File.Move(temp, StatusPath, true);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    public async Task RunAsync(CancellationToken ct)
    {
        Publish("Iniciando impressão");
        // Porta ocupada (agente antigo ainda aberto, por exemplo) não desliga a impressão até o próximo reinício: tenta de novo.
        while (!ct.IsCancellationRequested)
        {
            try { await ServeAsync(ct); return; }
            catch (IOException e) when (!ct.IsCancellationRequested)
            {
                Publish("Porta local ocupada ou indisponível. Confira se o agente antigo está em execução."); log("print: " + e.GetType().Name);
                Health(HealthStates.Down, "port_busy");
                try { await Task.Delay(TimeSpan.FromSeconds(60), ct); } catch (OperationCanceledException) { return; }
            }
        }
    }

    async Task ServeAsync(CancellationToken ct)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o => { o.Listen(IPAddress.Loopback, port); o.Limits.MaxRequestBodySize = 0; });
        await using var app = builder.Build();
        app.Use(async (context, next) =>
        {
            if (context.Request.Headers.Origin.ToString() != Origin || context.Connection.RemoteIpAddress is not { } ip || !IPAddress.IsLoopback(ip)
                || context.Request.Path != "/station") { context.Response.StatusCode = 403; return; }
            context.Response.Headers["Access-Control-Allow-Origin"] = Origin;
            context.Response.Headers["Cache-Control"] = "no-store";
            context.Response.Headers["Vary"] = "Origin";
            if (HttpMethods.IsOptions(context.Request.Method))
            {
                context.Response.Headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
                context.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
                context.Response.StatusCode = 204; return;
            }
            if (!HttpMethods.IsGet(context.Request.Method)) { context.Response.StatusCode = 405; return; }
            await next();
        });
        app.MapGet("/station", () => Results.Json(Volatile.Read(ref station)));
        try { await app.StartAsync(ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
        var failures = 0;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    printers = InstalledPrinters().Where(p => p.Length is > 0 and <= 160 && IsPhysical(p)).Distinct(StringComparer.Ordinal).Take(30).ToArray();
                    var result = await api.RpcAsync("workstation_print_poll_v1", new JsonObject { ["p_printers"] = new JsonArray(printers.Select(x => (JsonNode?)JsonValue.Create(x)).ToArray()) }, ct) as JsonObject;
                    if (result?["status"]?.GetValue<string>() != "ready" || !Guid.TryParse(result["server_id"]?.GetValue<string>(), out var server))
                    {
                        Volatile.Write(ref station, null); Publish("Impressão desativada ou indisponível.");
                        failures = 0; Health(HealthStates.Off);
                        await Task.Delay(TimeSpan.FromSeconds(30), ct); continue;
                    }
                    var defaultName = new PrinterSettings().PrinterName;
                    Volatile.Write(ref station, new Station(server.ToString(), printers.Contains(defaultName, StringComparer.Ordinal) ? defaultName : printers.Length == 1 ? printers[0] : null));
                    Publish(printers.Length > 0 ? "Conectado" : "Nenhuma impressora física instalada");
                    failures = 0;
                    // Computador sem impressora não é falha: ele só não imprime.
                    Health(printers.Length > 0 ? HealthStates.Ok : HealthStates.Off);
                    if (result["job"] is JsonObject job)
                    {
                        bool success = false;
                        try
                        {
                            var printer = job["printer"]!.GetValue<string>();
                            var width = job["width_mm"]!.GetValue<double>(); var height = job["height_mm"]!.GetValue<double>();
                            if (!printers.Contains(printer, StringComparer.Ordinal) || !double.IsFinite(width) || !double.IsFinite(height) || width < 10 || width > 210 || height < 10 || height > 297) throw new InvalidDataException();
                            var pages = job["pages"]!.AsArray().Select(x => x!.GetValue<string>()).ToArray();
                            Print(printer, width, height, ValidatePages(pages)); success = true;
                        }
                        catch (Exception e) { log("print spool: " + e.GetType().Name); Publish("Falha no envio. Confira a impressora."); }
                        // An interrupted or ambiguous spool submission is never retried.
                        await api.RpcAsync("workstation_print_complete_v1", new JsonObject { ["p_job_id"] = job["job_id"]!.DeepClone(), ["p_success"] = success }, ct);
                        continue;
                    }
                    await wake.WaitAsync(PollInterval, ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
                catch (Exception e)
                {
                    Volatile.Write(ref station, null); Publish("Serviço de impressão indisponível. Reconectando.");
                    log("print: " + e.GetType().Name);
                    Health(HealthStates.Down, "service_error");
                    // A conexão voltando acorda a espera.
                    await wake.WaitAsync(TimeSpan.FromMilliseconds(Math.Min(120_000, RetryDelay.TotalMilliseconds * (1 << Math.Min(failures++, 5)))), ct);
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally { Volatile.Write(ref station, null); Publish("Agente parado"); using var shutdown = new CancellationTokenSource(TimeSpan.FromSeconds(3)); await app.StopAsync(shutdown.Token); }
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

