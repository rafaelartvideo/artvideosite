using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Rtc;
using UnionWorld.Agent.Windows;

// Medição ponta a ponta: LiveSessionManager real -> WebRTC -> navegador real (headless), no mesmo computador.
// Uso: BrowserHarness [--seconds 10] [--codec auto|vp8] [--fps 30] [--width 0] [--kbps 16000] [--source synthetic|screen] [--mode view|support] [--browser <exe>]
// O Supabase é substituído por um servidor local de sinalização. No modo suporte, mouse/teclado, área de transferência e arquivos usam
// implementações de teste: nada é injetado neste computador e a área de transferência real não é lida nem alterada.
// Com --external nenhum navegador é aberto: o visualizador do CRM usa /session?mode=view|support, /signal e /signals (testes manuais).
// Para os testes de falha: --monitors 2 (dois monitores sintéticos), --fault no-answer|no-route e a rota /drop (o computador derruba a conexão).
// É loopback: valida codecs, protocolo e desempenho local, nunca a rede entre computadores.
string Option(string name, string fallback) { var i = Array.IndexOf(args, "--" + name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : fallback; }
var seconds = int.Parse(Option("seconds", "10"));
var codec = Option("codec", "auto");
int maxFps = int.Parse(Option("fps", "30")), maxWidth = int.Parse(Option("width", "0")), maxKbps = int.Parse(Option("kbps", "16000"));
var source = Option("source", "synthetic");
var capture = Option("capture", "auto");
var monitor = int.Parse(Option("monitor", "0"));
var mode = Option("mode", "view");
var browser = Option("browser", @"C:\Program Files\Google\Chrome\Application\chrome.exe");
var port = int.Parse(Option("port", "5199"));
var external = args.Contains("--external");
var fault = Option("fault", "");
var prefix = $"http://127.0.0.1:{port}/";
if (args.Contains("--motion")) Motion.Start(monitor);

IScreenCapture screen = source == "screen" ? new ScreenCaptureService(m => Console.WriteLine("agente: " + m)) : new Synthetic(int.Parse(Option("monitors", "1")));
var realtime = new Bridge { Fault = fault };
var gateway = new Gateway(mode, codec, maxFps, maxWidth, maxKbps) { Capture = capture, Monitor = monitor };
var factory = new VideoEncoderFactory((w, h, f, k) => new Vp8Encoder(w, h, f, k), m => Console.WriteLine("codificador: " + m));
var input = new RecordedInput();
var clipboard = new MemoryClipboard();
var files = new MemoryFiles();
var support = new SupportServices(input, clipboard, files, new AutoConsent());
var manager = new LiveSessionManager(gateway, realtime, screen, new QuietIndicator(), new SipSorceryPeerFactory(), m => Console.WriteLine("agente: " + m), factory, support);
var report = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
using var cts = new CancellationTokenSource();

const string Page = """
<!doctype html><meta charset="utf-8"><video id="v" autoplay muted playsinline></video><canvas id="c" width="64" height="36"></canvas><script>
(async () => {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const all = RTCRtpReceiver.getCapabilities('video').codecs;
  const h264 = all.filter(c => c.mimeType === 'video/H264' && /packetization-mode=1/.test(c.sdpFmtpLine || '') && /profile-level-id=42/.test(c.sdpFmtpLine || ''));
  const vp8 = all.filter(c => c.mimeType === 'video/VP8');
  const tx = pc.addTransceiver('video', { direction: 'recvonly' }); tx.setCodecPreferences([...h264, ...vp8]);
  const dc = pc.createDataChannel('uw', { ordered: true }); dc.binaryType = 'arraybuffer';
  const video = document.getElementById('v');
  pc.ontrack = e => { video.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
  const send = (event, payload) => fetch('/signal', { method: 'POST', body: JSON.stringify({ event, payload }) });
  pc.onicecandidate = e => { if (e.candidate) send('ice', { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex }); };
  const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
  let offered = false, answered = false; const queued = [];
  setInterval(async () => {
    for (const s of await (await fetch('/signals')).json()) {
      if (s.event === 'device_ready' && !offered) { offered = true; send('offer', { sdp: offer.sdp }); }
      if (s.event === 'answer') { await pc.setRemoteDescription({ type: 'answer', sdp: s.payload.sdp }); answered = true; }
      if (s.event === 'ice') queued.push(s.payload);
    }
    while (answered && queued.length) await pc.addIceCandidate(queued.shift()).catch(() => {});
  }, 150);

  const seen = { hello: null, stats: null, consent: [], clip: null, upload: null, download: { size: 0, chunks: 0, done: false, bad: 0 } };
  const say = m => dc.send(JSON.stringify(m));
  let supportDone = false;
  const support = () => {
    if (supportDone) return; supportDone = true;
    say({ t: 'in', k: 'mm', x: 0.25, y: 0.5 }); say({ t: 'in', k: 'md', x: 0.25, y: 0.5, b: 0 }); say({ t: 'in', k: 'mu', x: 0.25, y: 0.5, b: 0 });
    say({ t: 'in', k: 'wh', x: 0.5, y: 0.5, dy: 120 }); say({ t: 'in', k: 'kd', c: 'KeyA', key: 'a', m: 0 }); say({ t: 'in', k: 'ku', c: 'KeyA', key: 'a', m: 0 });
    say({ t: 'clip', op: 'set', text: 'do visualizador' }); say({ t: 'clip', op: 'get' });
    say({ t: 'file', op: 'offer', id: 1, name: '..\\..\\enviado.bin', size: 50000 });
    say({ t: 'file', op: 'request', id: 2 });
  };
  const upload = () => {
    const data = new Uint8Array(50000); for (let i = 0; i < data.length; i++) data[i] = i % 251;
    for (let at = 0; at < data.length; at += 12000) {
      const part = data.subarray(at, at + 12000), msg = new Uint8Array(6 + part.length);
      msg[0] = 0x55; msg[1] = 0x46; new DataView(msg.buffer).setUint32(2, 1); msg.set(part, 6); dc.send(msg);
    }
    say({ t: 'file', op: 'end', id: 1 });
  };
  dc.onmessage = e => {
    if (typeof e.data !== 'string') {
      const b = new Uint8Array(e.data);
      if (b[0] === 0x55 && b[1] === 0x46) { for (let i = 6; i < b.length; i++) if (b[i] !== (seen.download.size + i - 6) % 241) seen.download.bad++; seen.download.size += b.length - 6; seen.download.chunks++; }
      return;
    }
    const m = JSON.parse(e.data);
    if (m.t === 'hello') seen.hello = m;
    if (m.t === 'stats') seen.stats = m;
    if (m.t === 'consent') seen.consent.push(m.state);
    if (m.t === 'clip') seen.clip = m.text;
    if (m.t === 'file' && m.id === 1 && m.op === 'accept') upload();
    if (m.t === 'file' && m.id === 1 && m.op !== 'accept') seen.upload = m.op + (m.reason ? ':' + m.reason : '');
    if (m.t === 'file' && m.id === 2 && m.op === 'end') seen.download.done = true;
    if ((m.t === 'consent' && m.state === 'granted') || (m.t === 'grants' && m.grants.input)) setTimeout(support, 200);
  };

  const picture = () => {
    const g = document.getElementById('c').getContext('2d', { willReadFrequently: true }); g.drawImage(video, 0, 0, 64, 36);
    const d = g.getImageData(0, 0, 64, 36).data; let sum = 0, min = 255, max = 0;
    for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; sum += y; if (y < min) min = y; if (y > max) max = y; }
    return { mean: Math.round(sum / (d.length / 4)), min: Math.round(min), max: Math.round(max) };
  };
  const read = async () => {
    let v = null, rtt = 0; const st = await pc.getStats();
    st.forEach(s => { if (s.type === 'inbound-rtp' && s.kind === 'video') v = s; if (s.type === 'candidate-pair' && s.state === 'succeeded') rtt = (s.currentRoundTripTime || 0) * 1000; });
    return v ? { at: performance.now(), frames: v.framesDecoded, bytes: v.bytesReceived, packets: v.packetsReceived, lost: v.packetsLost, jitter: v.jitter, w: v.frameWidth, h: v.frameHeight,
      dropped: v.framesDropped, decode: v.totalDecodeTime, codec: v.codecId ? st.get(v.codecId)?.mimeType : null, rtt, decoder: v.decoderImplementation, key: v.keyFramesDecoded, freezes: v.freezeCount, pli: v.pliCount } : null;
  };
  let prev = null;
  setInterval(async () => {
    if (dc.readyState !== 'open') return;
    const c = await read(); if (!c) return; let loss = 0;
    if (prev) { const p = c.packets - prev.packets, l = Math.max(0, c.lost - prev.lost); loss = p + l > 0 ? l / (p + l) : 0; }
    prev = c; say({ t: 'rx', loss, jitter: Math.round(c.jitter * 1000), rtt: Math.round(c.rtt) });
  }, 2000);
  await new Promise(r => setTimeout(r, 7000)); const a = await read();
  await new Promise(r => setTimeout(r, __MS__)); const b = await read();
  const secs = a && b ? (b.at - a.at) / 1000 : 0, frames = secs ? b.frames - a.frames : 0;
  await fetch('/report', { method: 'POST', body: JSON.stringify(!secs ? { error: 'sem vídeo', a, b, ice: pc.iceConnectionState, pcState: pc.connectionState, seen: seen.stats } : {
    codec: b.codec, decoder: b.decoder, width: b.w, height: b.h, fps: +(frames / secs).toFixed(1), kbps: Math.round((b.bytes - a.bytes) * 8 / 1000 / secs),
    decode_ms: frames ? +((b.decode - a.decode) * 1000 / frames).toFixed(1) : null, dropped: b.dropped - a.dropped, lost: b.lost - a.lost, keyframes: b.key, pli: b.pli, freezes: b.freezes,
    picture: picture(), agent: seen.stats, hello: seen.hello && { mode: seen.hello.mode, encoder: seen.hello.encoder, displays: seen.hello.displays },
    support: { consent: seen.consent, clip: seen.clip, upload: seen.upload, download: seen.download } }) });
})();
</script>
""";

var listener = new HttpListener(); listener.Prefixes.Add(prefix); listener.Start();
_ = Task.Run(async () =>
{
    while (!cts.IsCancellationRequested)
    {
        HttpListenerContext ctx; try { ctx = await listener.GetContextAsync(); } catch (Exception) { break; }
        try
        {
            var path = ctx.Request.Url!.AbsolutePath; string body;
            using (var reader = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) body = await reader.ReadToEndAsync();
            var response = "";
            if (path == "/") { response = Page.Replace("__MS__", (seconds * 1000).ToString()); ctx.Response.ContentType = "text/html; charset=utf-8"; }
            else if (path == "/session")
            {
                gateway.Mode = ctx.Request.QueryString["mode"] == "support" ? "support" : "view";
                var id = Guid.NewGuid();
                manager.Start(id);
                response = new JsonObject { ["session"] = id.ToString(), ["topic"] = "wslive:" + id }.ToJsonString();
            }
            else if (path == "/drop") manager.Stop("connection_failed");
            else if (path == "/signal") { var n = JsonNode.Parse(body)!.AsObject(); realtime.Raise(ctx.Request.QueryString["topic"], n["event"]!.GetValue<string>(), (JsonObject)n["payload"]!.DeepClone()); }
            else if (path == "/signals") { var list = new JsonArray(); var box = realtime.Channel(ctx.Request.QueryString["topic"]); while (box.Out.TryDequeue(out var s)) list.Add(new JsonObject { ["event"] = s.Event, ["payload"] = s.Payload.DeepClone() }); response = list.ToJsonString(); }
            else if (path == "/report") report.TrySetResult(body);
            var bytes = Encoding.UTF8.GetBytes(response); ctx.Response.OutputStream.Write(bytes); ctx.Response.Close();
        }
        catch (Exception e) { Console.WriteLine("http: " + e.Message); }
    }
});

if (external)
{
    await Task.Delay(TimeSpan.FromSeconds(seconds), cts.Token);
    manager.Stop("bench"); await manager.WaitIdleAsync(TimeSpan.FromSeconds(8));
    Console.WriteLine($"SUPORTE comandos={string.Join(",", input.Applied)} área_de_transferência={clipboard.Value} arquivo={files.SavedName}:{files.Bytes} registros={string.Join(" ", gateway.Audit)}");
    cts.Cancel(); listener.Stop();
    return 0;
}

var profileDir = Path.Combine(Path.GetTempPath(), "uw-harness-profile-" + port);
var process = Process.Start(new ProcessStartInfo(browser, $"--headless=new --autoplay-policy=no-user-gesture-required --disable-features=WebRtcHideLocalIpsWithMdns --user-data-dir=\"{profileDir}\" --no-first-run {prefix}") { UseShellExecute = false })!;
var self = Process.GetCurrentProcess();
Console.WriteLine("PID " + self.Id);
manager.Start(Guid.NewGuid());
await Task.Delay(7000);
self.Refresh();
var cpu0 = self.TotalProcessorTime; var alloc0 = GC.GetTotalAllocatedBytes(); var sw = Stopwatch.StartNew(); var peak = 0L;
while (!report.Task.IsCompleted && sw.Elapsed.TotalSeconds < seconds + 20) { await Task.Delay(250); self.Refresh(); peak = Math.Max(peak, self.WorkingSet64); }
var cpu = (self.TotalProcessorTime - cpu0).TotalMilliseconds / sw.ElapsedMilliseconds / Environment.ProcessorCount * 100;
var alloc = (GC.GetTotalAllocatedBytes() - alloc0) / sw.Elapsed.TotalSeconds / 1e6;
Console.WriteLine($"RESULTADO captura={capture}->{screen.Backend} codec={codec} limites={maxFps}fps/{(maxWidth == 0 ? "nativa" : maxWidth + "px")}/{maxKbps}kbps fonte={source} modo={mode}");
Console.WriteLine("NAVEGADOR " + (report.Task.IsCompleted ? report.Task.Result : "(sem relatório)"));
Console.WriteLine($"PROCESSO cpu={cpu:F1}% da máquina alocação={alloc:F0} MB/s memória_pico={peak / 1e6:F0} MB");
manager.Stop("bench"); await manager.WaitIdleAsync(TimeSpan.FromSeconds(8));
if (mode == "support")
    Console.WriteLine($"SUPORTE comandos={string.Join(",", input.Applied)} soltou_ao_final={input.Released > 0} área_de_transferência={clipboard.Value} arquivo={files.SavedName}:{files.Bytes} íntegro={files.Intact} registros={string.Join(" ", gateway.Audit)}");
Console.WriteLine($"ENCERRAMENTO motivo={gateway.EndReason}");
cts.Cancel(); listener.Stop();
try { process.Kill(true); } catch (Exception) { }
(screen as IDisposable)?.Dispose();
return report.Task.IsCompleted ? 0 : 1;

sealed class Gateway(string mode, string codec, int fps, int width, int kbps) : IDeviceGateway
{
    public string Mode { get; set; } = mode;
    public string Capture { get; set; } = "auto";
    public int Monitor { get; set; }
    public ConcurrentQueue<string> Audit { get; } = new();
    public string? EndReason;
    JsonObject Grants() => new() { ["input"] = Mode == "support", ["clipboard"] = Mode == "support", ["files_send"] = Mode == "support", ["files_receive"] = Mode == "support" };
    public Task<string> AccessTokenAsync(CancellationToken ct) => Task.FromResult("t");
    public Task<JsonNode?> RpcAsync(string function, JsonObject a, CancellationToken ct)
    {
        JsonNode? result = function switch
        {
            "workstation_live_accept_v1" => new JsonObject
            {
                ["ok"] = true, ["topic"] = "wslive:" + a["p_session_id"], ["monitor"] = Monitor, ["profile"] = "auto", ["viewer"] = "Bancada", ["mode"] = Mode, ["grants"] = Grants(),
                ["settings"] = new JsonObject
                {
                    ["max_fps"] = 15, ["max_width"] = 1920, ["quality"] = 60, ["max_kbps"] = 6000,
                    ["v2"] = new JsonObject { ["fps"] = fps, ["width"] = width, ["kbps"] = kbps, ["codec"] = codec, ["preset"] = "normal", ["hw"] = true, ["adaptive"] = true, ["notice_mode"] = "full", ["capture"] = Capture },
                },
            },
            "workstation_remote_consent_v1" => new JsonObject { ["ok"] = true, ["grants"] = Grants() },
            "workstation_live_report_v1" => new JsonObject { ["status"] = "active", ["mode"] = Mode, ["grants"] = Grants() },
            "workstation_remote_event_v1" => JsonValue.Create(true),
            _ => new JsonObject { ["ok"] = true },
        };
        if (function == "workstation_remote_event_v1") Audit.Enqueue(string.Join(":", a.Select(p => p.Value?.ToString()).Skip(1)));
        if (function == "workstation_live_end_v1") EndReason = a["p_reason"]?.GetValue<string>();
        return Task.FromResult(result);
    }
    public Task<JsonObject?> FunctionAsync(string name, JsonObject body, CancellationToken ct) => Task.FromResult<JsonObject?>(new JsonObject { ["iceServers"] = new JsonArray() });
    public Task<JsonObject?> UploadCaptureAsync(ReadOnlyMemory<byte> jpeg, JsonObject meta, CancellationToken ct) => Task.FromResult<JsonObject?>(null);
}

/// <summary>Um canal por sessão, como o Realtime real. Sem tópico na requisição, vale o canal mais recente.</summary>
sealed class Bridge : IRealtimeConnection
{
    readonly ConcurrentDictionary<string, BridgeChannel> channels = new();
    volatile string latest = "";
    public bool Connected => true;
    public string Fault { get; init; } = "";
    public BridgeChannel Channel(string? topic) => channels.GetOrAdd(topic ?? latest, t => new BridgeChannel(t) { Fault = Fault });
    public void Raise(string? topic, string name, JsonObject payload) { if (Fault != "no-route" || name != "ice") Channel(topic).Raise(name, payload); }
    public Task<IRealtimeChannel> JoinAsync(string topic, CancellationToken ct) { latest = topic; return Task.FromResult<IRealtimeChannel>(Channel(topic)); }
}

sealed class BridgeChannel(string topic) : IRealtimeChannel
{
    public ConcurrentQueue<(string Event, JsonObject Payload)> Out { get; } = new();
    public string Topic => topic;
    public event Action<string, JsonObject>? Broadcast;
    public void Raise(string name, JsonObject payload) => Broadcast?.Invoke(name, payload);
    public string Fault { get; init; } = "";
    public Task SendAsync(string eventName, JsonObject payload, CancellationToken ct)
    {
        if (Fault == "no-answer" && eventName == "answer") return Task.CompletedTask;
        if (Fault == "no-route")
        {
            if (eventName == "ice") return Task.CompletedTask;
            if (eventName == "answer") payload = new JsonObject { ["sdp"] = string.Join("\r\n", payload["sdp"]!.GetValue<string>().Split("\r\n").Where(line => !line.StartsWith("a=candidate"))) };
        }
        Out.Enqueue((eventName, payload)); return Task.CompletedTask;
    }
    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}

sealed class QuietIndicator : ISharingIndicator
{
    public void Show(string viewer, string notice, NoticeMode mode = NoticeMode.Full, bool remoteControl = false) => Console.WriteLine($"aviso local: {mode} controle={remoteControl}");
    public void Hide() => Console.WriteLine("aviso local: fechado");
}

sealed class AutoConsent : IConsentPrompt
{
    public async Task<bool> AskAsync(string viewer, SupportGrants requested, TimeSpan timeout, CancellationToken ct) { await Task.Delay(1000, ct); return true; }
}

sealed class RecordedInput : IRemoteInput
{
    public ConcurrentQueue<string> Applied { get; } = new();
    public int Released;
    public void Apply(RemoteInputEvent input, MonitorInfo monitor) => Applied.Enqueue(input.Kind);
    public void ReleaseAll() => Interlocked.Increment(ref Released);
}

sealed class MemoryClipboard : ILocalClipboard
{
    public string Value = "do computador";
    public string? GetText() => Value;
    public void SetText(string text) => Value = text;
}

sealed class MemoryFiles : ILocalFiles
{
    readonly MemoryStream content = new();
    public string? SavedName; public long Bytes; public bool Intact;
    public (Stream Content, string SavedName, Action Discard) Create(string suggestedName) => (content, WindowsFiles.Sanitize(suggestedName), () => content.SetLength(0));
    public Task<LocalFile?> PickAsync(string viewer, CancellationToken ct) =>
        Task.FromResult<LocalFile?>(new LocalFile("do-computador.bin", new MemoryStream(Enumerable.Range(0, 40_000).Select(i => (byte)(i % 241)).ToArray())));
    public void Saved(string savedName)
    {
        var data = content.ToArray();
        SavedName = savedName; Bytes = data.Length; Intact = data.Select((b, i) => b == i % 251).All(x => x);
    }
}

/// <summary>Conteúdo parecido com uma tela (texto rolando), em movimento contínuo, passando pela mesma conversão de cor da captura real.</summary>
/// <summary>Janela animada (480x270, sem roubar o foco) no monitor capturado: "tela em movimento" reproduzível nas medições.</summary>
static class Motion
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    sealed class Window : System.Windows.Forms.Form
    {
        protected override bool ShowWithoutActivation => true;
        protected override System.Windows.Forms.CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08000000 | 0x80 | 0x08; return p; } }
        public Window() => DoubleBuffered = true;
        int tick;
        protected override void OnPaint(System.Windows.Forms.PaintEventArgs e)
        {
            tick += 7; e.Graphics.Clear(Color.White);
            for (var i = 0; i < 12; i++) e.Graphics.FillRectangle(i % 2 == 0 ? Brushes.SteelBlue : Brushes.DarkOrange, (tick + i * 43) % ClientSize.Width, i * ClientSize.Height / 12, 60, ClientSize.Height / 14);
            using var font = new Font("Consolas", 20); e.Graphics.DrawString("medição " + tick, font, Brushes.Black, 12, 12);
        }
    }

    public static void Start(int monitor)
    {
        SetProcessDpiAwarenessContext(-4);
        var thread = new Thread(() =>
        {
            var area = System.Windows.Forms.Screen.AllScreens[monitor].WorkingArea;
            using var form = new Window { FormBorderStyle = System.Windows.Forms.FormBorderStyle.None, ShowInTaskbar = false, StartPosition = System.Windows.Forms.FormStartPosition.Manual, Bounds = new Rectangle(area.Left + 8, area.Bottom - 278, 480, 270) };
            using var timer = new System.Windows.Forms.Timer { Interval = 15 };
            timer.Tick += (_, _) => form.Invalidate(); timer.Start();
            System.Windows.Forms.Application.Run(form);
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.STA); thread.Start();
    }
}

sealed class Synthetic(int monitors = 1) : IScreenCapture
{
    const int Width = 1920, Height = 1080;
    byte[]? tall; int offset;
    public string Backend => "synthetic";
    public void Release() { }
    public IReadOnlyList<MonitorInfo> Monitors() => Enumerable.Range(0, monitors).Select(i => new MonitorInfo(i, "Sintético " + (i + 1), Width, Height, i == 0)).ToArray();
    public ScreenFrame? Capture(int monitorIndex, int maxWidth, int quality) => null;
    public RawFrame? CaptureRaw(int monitorIndex, int maxWidth) => null;

    public unsafe bool CaptureInto(int monitorIndex, int maxWidth, VideoFrame target, out bool changed)
    {
        tall ??= Build();
        offset = (offset + 4) % Height;
        fixed (byte* data = tall) FrameConverter.FromBgra((IntPtr)(data + offset * Width * 4), Width, Height, Width * 4, maxWidth, target.Layout, target);
        changed = true;
        return true;
    }

    static byte[] Build()
    {
        using var bmp = new Bitmap(Width, Height * 2, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.White);
            using var font = new Font("Consolas", 11);
            var rnd = new Random(7);
            for (var y = 0; y < Height * 2; y += 18)
                g.DrawString($"{y % Height:D5}  Ordem de serviço {rnd.Next(1000, 9999)} - cliente aguardando orçamento - R$ {rnd.Next(10, 900)},00  " + new string('=', rnd.Next(5, 60)), font, y % 90 == 0 ? Brushes.DarkBlue : Brushes.Black, 8, y);
            for (var i = 0; i < 12; i++) g.FillRectangle(i % 2 == 0 ? Brushes.SteelBlue : Brushes.Gainsboro, Width * 2 / 3, i * Height / 6, Width / 4, Height / 12);
        }
        var data = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var bytes = new byte[Width * Height * 2 * 4];
        Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
        bmp.UnlockBits(data);
        return bytes;
    }
}
