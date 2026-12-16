using System.Net.WebSockets;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Drawing.Printing;
using System.Runtime.InteropServices;
using System.Threading.Channels;

namespace UnionWorld.PrintAgent;

sealed record SourceConfig(string Kind,string Url,string PublicKey,string Email,string Password,string Token,string? ServerId,string? AgentSlug,string? TicketPrinter,int? OperatingStartHour=null,int? OperatingEndHour=null,int? FeedLines=null,string[]? AllowedPrinters=null,bool Enabled=true);
sealed record RemoteConfig(SourceConfig[] Sources);
sealed class RemotePrintWorker
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { PropertyNameCaseInsensitive=true };
    static readonly HttpClient Http = new() { Timeout=TimeSpan.FromSeconds(30) };
    readonly SourceConfig cfg;
    readonly Action<string> log;
    readonly SemaphoreSlim printerGate;
    string access="";
    string device="";
    readonly string[] printers;
    public RemotePrintWorker(SourceConfig config, Action<string> report, SemaphoreSlim gate)
    {
        cfg=config; log=report; printerGate=gate;
        if(cfg.Kind!="crm"&&cfg.Kind!="fila")throw new ArgumentException("Fonte inválida");
        if(!Uri.TryCreate(cfg.Url,UriKind.Absolute,out var uri)||uri.Scheme!="https"||!uri.Host.EndsWith(".supabase.co",StringComparison.OrdinalIgnoreCase)||uri.AbsolutePath!="/"||!string.IsNullOrEmpty(uri.Query)||!string.IsNullOrEmpty(uri.UserInfo))throw new ArgumentException("URL de projeto inválida");
        if(string.IsNullOrWhiteSpace(cfg.Token)||string.IsNullOrWhiteSpace(cfg.Email)||string.IsNullOrWhiteSpace(cfg.Password)||string.IsNullOrWhiteSpace(cfg.PublicKey))throw new ArgumentException("Configuração incompleta");
        if(cfg.Kind=="crm"&&!Guid.TryParse(cfg.ServerId,out _))throw new ArgumentException("ID do servidor inválido");
        if(cfg.Kind=="fila"&&(string.IsNullOrWhiteSpace(cfg.AgentSlug)||string.IsNullOrWhiteSpace(cfg.TicketPrinter)))throw new ArgumentException("Configure a impressora da fila");
        if(cfg.OperatingStartHour is <0 or >23 || cfg.OperatingEndHour is <0 or >23 || cfg.FeedLines is <11 or >18)throw new ArgumentException("Horário ou avanço inválido");
        printers=PrinterSettings.InstalledPrinters.Cast<string>().Where(x=>x.Length<=160 && (cfg.AllowedPrinters??Array.Empty<string>()).Contains(x,StringComparer.Ordinal)).Take(30).ToArray();
        if(cfg.Kind=="crm"&&printers.Length==0)throw new ArgumentException("Configure allowedPrinters com os nomes exatos dos drivers compartilhados");
    }
    string BaseUrl=>cfg.Url.TrimEnd('/');
    async Task<JsonElement> Request(string path,object body,bool authenticated,CancellationToken ct)
    {
        using var req=new HttpRequestMessage(HttpMethod.Post,BaseUrl+path);
        req.Headers.Add("apikey",cfg.PublicKey);
        if(authenticated)req.Headers.Authorization=new("Bearer",access);
        req.Content=JsonContent.Create(body);
        using var resp=await Http.SendAsync(req,ct);
        if(!resp.IsSuccessStatusCode)throw new InvalidOperationException("API "+(int)resp.StatusCode);
        using var doc=JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));return doc.RootElement.Clone();
    }
    Task<JsonElement> Rpc(string fn,object body,CancellationToken ct)=>Request("/rest/v1/rpc/"+fn,body,true,ct);
    async Task Login(CancellationToken ct)
    {
        var login=await Request("/auth/v1/token?grant_type=password",new{email=cfg.Email,password=cfg.Password},false,ct);
        access=login.GetProperty("access_token").GetString()??throw new InvalidOperationException("Sessão inválida");
        var result=cfg.Kind=="crm"
          ?await Rpc("bind_union_print_server",new{p_server_id=cfg.ServerId,p_token=cfg.Token,p_printers=printers},ct)
          :await Rpc("bind_union_fila_print_server",new{p_agent_slug=cfg.AgentSlug,p_agent_token=cfg.Token},ct);
        device=result.GetString()??throw new InvalidOperationException("Pareamento inválido");
    }
    int StartHour=>cfg.OperatingStartHour??(cfg.Kind=="fila"?7:0);
    int EndHour=>cfg.OperatingEndHour??(cfg.Kind=="fila"?20:0);
    bool InHours(DateTime now)=>StartHour==EndHour||(StartHour<EndHour?now.Hour>=StartHour&&now.Hour<EndHour:now.Hour>=StartHour||now.Hour<EndHour);
    TimeSpan UntilHour(DateTime now,int hour){var next=now.Date.AddHours(hour);if(next<=now)next=next.AddDays(1);return next-now;}
    public async Task Run(CancellationToken stop)
    {
        int failures=0;
        while(!stop.IsCancellationRequested)
        {
            try {
                if(!InHours(DateTime.Now)){log(cfg.Kind+": fora do expediente; conexão pausada.");await Task.Delay(UntilHour(DateTime.Now,StartHour),stop);continue;}
                await Login(stop);
                await Listen(stop,()=>failures=0);
            } catch(OperationCanceledException) when(stop.IsCancellationRequested){break;}
            catch(Exception){log(cfg.Kind+": conexão indisponível; reconexão com espera progressiva.");}
            // no tight retry loops; connection failures do not cause job claims
            var delay=Math.Min(300,5*Math.Pow(2,Math.Min(6,failures++)))+Random.Shared.Next(0,5);
            try{await Task.Delay(TimeSpan.FromSeconds(delay),stop);}catch(OperationCanceledException){break;}
        }
    }
    async Task Listen(CancellationToken stop,Action connected)
    {
        using var life=CancellationTokenSource.CreateLinkedTokenSource(stop);
        var sessionLimit=TimeSpan.FromMinutes(45);
        if(StartHour!=EndHour){var end=UntilHour(DateTime.Now,EndHour);if(end<sessionLimit)sessionLimit=end;}
        life.CancelAfter(sessionLimit); // refresh auth via bounded reconnect, not per job
        var ct=life.Token;
        using var ws=new ClientWebSocket();
        var endpoint=new UriBuilder(BaseUrl){Scheme="wss",Port=-1,Path="/realtime/v1/websocket",Query="apikey="+Uri.EscapeDataString(cfg.PublicKey)+"&vsn=1.0.0"}.Uri;
        await ws.ConnectAsync(endpoint,ct);
        string topic="realtime:union-print-"+cfg.Kind+":"+device;
        async Task Send(object value){await ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value))),WebSocketMessageType.Text,true,ct);}
        async Task<JsonElement> Receive(){
            var buf=new byte[8192];using var mem=new MemoryStream();WebSocketReceiveResult result;
            do{result=await ws.ReceiveAsync(new ArraySegment<byte>(buf),ct);if(result.MessageType==WebSocketMessageType.Close)throw new IOException("Socket closed");mem.Write(buf,0,result.Count);if(mem.Length>65536)throw new IOException("Unexpected message size");}while(!result.EndOfMessage);
            using var d=JsonDocument.Parse(mem.ToArray());return d.RootElement.Clone();
        }
        await Send(new{topic,@event="phx_join",payload=new{config=new{broadcast=new{ack=false,self=false},presence=new{enabled=false},postgres_changes=Array.Empty<object>(),@private=true},access_token=access},@ref="1"});
        var first=await Receive().WaitAsync(TimeSpan.FromSeconds(20),ct);
        if(first.GetProperty("event").GetString()!="phx_reply"||first.GetProperty("payload").GetProperty("status").GetString()!="ok")throw new IOException("Realtime denied");
        connected();log(cfg.Kind+": conectado por eventos.");
        var wake=Channel.CreateBounded<bool>(new BoundedChannelOptions(1){FullMode=BoundedChannelFullMode.DropWrite});
        wake.Writer.TryWrite(true); // catch any jobs before connection
        async Task Read(){
            while(!ct.IsCancellationRequested){
                var msg=await Receive();var ev=msg.GetProperty("event").GetString();
                if(ev=="broadcast"&&msg.TryGetProperty("payload",out var p)&&p.TryGetProperty("event",out var e)&&e.GetString()=="wake")wake.Writer.TryWrite(true);
                if(ev is "phx_error" or "phx_close")throw new IOException("Realtime disconnected");
                if(ev=="phx_reply"&&msg.TryGetProperty("ref",out var rf)&&rf.ValueKind==JsonValueKind.String&&rf.GetString()?.StartsWith("hb-")==true)Interlocked.Exchange(ref lastHeartbeatAck,Environment.TickCount64);
            }
        }
        async Task Heartbeat(){
            long i=0;Interlocked.Exchange(ref lastHeartbeatAck,Environment.TickCount64);
            using var timer=new PeriodicTimer(TimeSpan.FromSeconds(25));
            while(await timer.WaitForNextTickAsync(ct)){
                if(Environment.TickCount64-Interlocked.Read(ref lastHeartbeatAck)>70000)throw new IOException("Heartbeat timeout");
                await Send(new{topic="phoenix",@event="heartbeat",payload=new{},@ref="hb-"+(++i)});
            }
        }
        async Task Reconcile(){
            using var timer=new PeriodicTimer(TimeSpan.FromMinutes(5));
            while(await timer.WaitForNextTickAsync(ct))wake.Writer.TryWrite(true);
        }
        async Task Consume(){
            await foreach(var _ in wake.Reader.ReadAllAsync(ct)){
                // Coalesce duplicate signals. One claim loop per source; no automatic spool retry.
                if(await Drain(ct))wake.Writer.TryWrite(true);
                await Task.Delay(500,ct);
            }
        }
        var tasks=new[]{Read(),Heartbeat(),Reconcile(),Consume()};
        try{await await Task.WhenAny(tasks);}finally{life.Cancel();try{await Task.WhenAll(tasks);}catch{}}
    }
    long lastHeartbeatAck;
    async Task<bool> Drain(CancellationToken ct)
    {
        for(int i=0;i<50;i++){
            // Claim only when the shared spooler gate is available; never leave jobs waiting behind another source.
            await printerGate.WaitAsync(ct);
            try{
                var jobs=cfg.Kind=="crm"
                    ?await Rpc("claim_union_print_dispatch",new{p_server_id=cfg.ServerId,p_token=cfg.Token},ct)
                    :await Rpc("claim_union_fila_print_job",new{p_agent_slug=cfg.AgentSlug,p_agent_token=cfg.Token},ct);
                if(jobs.ValueKind!=JsonValueKind.Array||jobs.GetArrayLength()==0)return false;
                var job=jobs[0];var id=job.GetProperty("job_id").GetString();
                bool success=false;
                try{
                    if(cfg.Kind=="crm"){
                        var printer=job.GetProperty("printer").GetString()??"";
                        if(!printers.Contains(printer,StringComparer.Ordinal))throw new InvalidOperationException("Impressora não autorizada");
                        var pages=job.GetProperty("pages").EnumerateArray().Select(x=>x.GetString()??"").ToArray();
                        var images=AgentForm.ValidatePages(pages);
                        AgentForm.Print(printer,job.GetProperty("width_mm").GetDouble(),job.GetProperty("height_mm").GetDouble(),images);
                    }else{
                        if(!PrinterSettings.InstalledPrinters.Cast<string>().Contains(cfg.TicketPrinter))throw new InvalidOperationException("Impressora da fila não instalada");
                        RawTicketPrinter.Send(cfg.TicketPrinter!,RawTicketPrinter.Build(job,cfg.FeedLines??13));
                    }
                    success=true;
                }catch(Exception){log(cfg.Kind+": falha de impressão; conferência manual necessária.");}
                // If acknowledgement fails, stop; a claimed job becomes uncertain, never silently reprinted.
                if(cfg.Kind=="crm")await Rpc("complete_union_print_dispatch",new{p_server_id=cfg.ServerId,p_token=cfg.Token,p_job_id=id,p_success=success},ct);
                else await Rpc("complete_union_fila_print_job",new{p_agent_slug=cfg.AgentSlug,p_agent_token=cfg.Token,p_job_id=id,p_success=success,p_error_message=success?null:"Confira a impressora antes de reimprimir."},ct);
                if(success)log(cfg.Kind+": trabalho enviado ao spooler.");
            }finally{printerGate.Release();}
        }
        return true;
    }
}

static class RawTicketPrinter
{
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] sealed class DocInfo {public string pDocName="Senha Union Fila";public string? pOutputFile=null;public string pDataType="RAW";}
    [DllImport("winspool.drv",EntryPoint="OpenPrinterW",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool OpenPrinter(string name,out IntPtr handle,IntPtr defaults);
    [DllImport("winspool.drv",SetLastError=true)] static extern bool ClosePrinter(IntPtr handle);
    [DllImport("winspool.drv",EntryPoint="StartDocPrinterW",CharSet=CharSet.Unicode,SetLastError=true)] static extern int StartDocPrinter(IntPtr handle,int level,[In] DocInfo info);
    [DllImport("winspool.drv",SetLastError=true)] static extern bool EndDocPrinter(IntPtr handle);
    [DllImport("winspool.drv",SetLastError=true)] static extern bool StartPagePrinter(IntPtr handle);
    [DllImport("winspool.drv",SetLastError=true)] static extern bool EndPagePrinter(IntPtr handle);
    [DllImport("winspool.drv",SetLastError=true)] static extern bool WritePrinter(IntPtr handle,byte[] bytes,int count,out int written);
    public static byte[] Build(JsonElement job,int feedLines){
        var bytes=new List<byte>();void Cmd(params byte[] value)=>bytes.AddRange(value);
        string Value(string name)=>job.TryGetProperty(name,out var x)&&x.ValueKind==JsonValueKind.String?x.GetString()??"":"";
        void Line(string value=""){
            var clean=string.Concat(value.Normalize(NormalizationForm.FormD).Where(c=>!char.IsControl(c)&&System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c)!=System.Globalization.UnicodeCategory.NonSpacingMark));
            bytes.AddRange(Encoding.ASCII.GetBytes(clean));bytes.Add(10);
        }
        Cmd(27,64,27,97,1,27,69,1,29,33,17);Line("FILA DE ATENDIMENTO");Cmd(29,33,0,27,69,0,29,33,16);Line("Aguarde sua senha ser chamada.");
        Cmd(29,33,0,27,69,1,29,33,17);Line(Value("service_type_name").ToUpperInvariant());Cmd(29,33,0,27,69,0,27,69,1,29,33,51);
        var number=System.Text.RegularExpressions.Regex.Replace(Value("ticket_number").Trim().ToUpperInvariant(),"^([A-Z]+)-?(\\d+)$","$1-$2");Line(number);
        Cmd(29,33,0,27,69,0,29,33,16);
        if(DateTimeOffset.TryParse(Value("issued_at"),out var date))Line("Emitida em "+date.ToLocalTime().ToString("dd/MM/yyyy HH:mm"));
        Cmd(29,33,0);
        if(!string.IsNullOrWhiteSpace(Value("os_access_code"))){Line();Cmd(27,69,1);Line("CODIGO PARA ABRIR OS");Cmd(29,33,34);Line(Value("os_access_code"));Cmd(29,33,0,27,69,0);}
        for(int i=0;i<feedLines;i++)Line();return bytes.ToArray();
    }
    public static void Send(string name,byte[] bytes){
        if(!OpenPrinter(name,out var handle,IntPtr.Zero))throw new IOException("OpenPrinter");
        try{if(StartDocPrinter(handle,1,new DocInfo())==0)throw new IOException("StartDocPrinter");
            try{if(!StartPagePrinter(handle))throw new IOException("StartPagePrinter");try{if(!WritePrinter(handle,bytes,bytes.Length,out var count)||count!=bytes.Length)throw new IOException("WritePrinter");}finally{EndPagePrinter(handle);}}finally{EndDocPrinter(handle);}
        }finally{ClosePrinter(handle);}
    }
}
