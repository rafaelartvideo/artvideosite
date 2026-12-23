using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Text;
using UnionWorld.Agent.Core.Live;
using UnionWorld.Agent.Rtc;
using UnionWorld.Agent.Windows;

// Uso: BrowserHarness <caminho do navegador> [segundos]. Abre o navegador (headless) numa página que pede vídeo VP8 + canal de dados como o
// visualizador do CRM, conecta ao SipSorceryPeer, transmite a tela real (WGC → VP8) com adaptação por relatório "rx" e imprime o que o
// navegador mediu. Loopback no mesmo computador: valida a interoperabilidade com um navegador real, não a rede entre máquinas.
var browser = args.Length > 0 ? args[0] : @"C:\Program Files\Google\Chrome\Application\chrome.exe";
var seconds = args.Length > 1 ? int.Parse(args[1]) : 12;
const string prefix = "http://127.0.0.1:5199/";

var capture = new ScreenCaptureService();
var peer = new SipSorceryPeer();
var candidates = new ConcurrentQueue<string>();
var report = new TaskCompletionSource<string>();
var rxLog = new ConcurrentQueue<string>();
var quality = new AdaptiveQuality(new LiveLimits(10, 1280, 60, 1500), LiveProfile.Full);
var cts = new CancellationTokenSource();
var opened = new TaskCompletionSource();
peer.LocalCandidate += (c, mid, idx) => candidates.Enqueue(System.Text.Json.JsonSerializer.Serialize(new { candidate = c, sdpMid = mid, sdpMLineIndex = idx }));
peer.ChannelOpened += () => opened.TrySetResult();
peer.TextMessage += text =>
{
    if (ControlMessages.ParseViewer(text) is { Type: "rx" } m) { quality.ObserveVideo(m.Loss, m.JitterMs, m.RttMs); rxLog.Enqueue($"loss={m.Loss:F3} jitter={m.JitterMs:F0}ms rtt={m.RttMs:F0}ms nivel={quality.Level}"); }
};

const string html = """
<!doctype html><meta charset="utf-8"><video id="v" autoplay muted playsinline></video><script>
(async () => {
  const log = [];
  const pc = new RTCPeerConnection({ iceServers: [] });
  const caps = RTCRtpReceiver.getCapabilities('video').codecs.filter(c => c.mimeType.toLowerCase() === 'video/vp8');
  const tx = pc.addTransceiver('video', { direction: 'recvonly' }); tx.setCodecPreferences(caps);
  const dc = pc.createDataChannel('uw', { ordered: true });
  pc.ontrack = e => { document.getElementById('v').srcObject = e.streams[0] ?? new MediaStream([e.track]); };
  pc.onicecandidate = e => { if (e.candidate) fetch('/candidate', { method: 'POST', body: JSON.stringify({ candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex }) }); };
  let prev = null; let hello = null;
  dc.onmessage = e => { if (typeof e.data === 'string') { const m = JSON.parse(e.data); if (m.t === 'hello') hello = m; } };
  const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
  const r = await fetch('/offer', { method: 'POST', body: offer.sdp });
  await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
  const poll = setInterval(async () => { const cs = await (await fetch('/candidates')).json(); for (const c of cs) await pc.addIceCandidate(c).catch(() => {}); }, 300);
  dc.onopen = () => {
    setInterval(async () => {
      const stats = await pc.getStats(); let cur = null, rtt = 0;
      stats.forEach(s => { if (s.type === 'inbound-rtp' && s.kind === 'video') cur = { bytes: s.bytesReceived, packets: s.packetsReceived, lost: s.packetsLost, frames: s.framesDecoded, jitter: s.jitter, w: s.frameWidth, h: s.frameHeight, at: performance.now() };
        if (s.type === 'candidate-pair' && s.state === 'succeeded' && typeof s.currentRoundTripTime === 'number') rtt = s.currentRoundTripTime * 1000; });
      if (!cur) return;
      let loss = 0; if (prev) { const p = cur.packets - prev.packets, l = Math.max(0, cur.lost - prev.lost); loss = p + l > 0 ? l / (p + l) : 0; }
      prev = cur; dc.send(JSON.stringify({ t: 'rx', loss, jitter: Math.round(cur.jitter * 1000), rtt: Math.round(rtt) }));
    }, 2000);
  };
  setTimeout(async () => {
    const stats = await pc.getStats(); const out = { hello, pairs: [] };
    stats.forEach(s => { if (s.type === 'inbound-rtp' && s.kind === 'video') out.video = { framesDecoded: s.framesDecoded, framesDropped: s.framesDropped, w: s.frameWidth, h: s.frameHeight, bytes: s.bytesReceived, packetsLost: s.packetsLost, codecId: s.codecId, fps: s.framesPerSecond };
      if (s.type === 'codec') out.pairs.push(s.mimeType); });
    const v = document.getElementById('v'); out.videoElement = { w: v.videoWidth, h: v.videoHeight, paused: v.paused };
    await fetch('/report', { method: 'POST', body: JSON.stringify(out) }); clearInterval(poll);
  }, __MS__);
})();
</script>
""";

var listener = new HttpListener(); listener.Prefixes.Add(prefix); listener.Start();
var server = Task.Run(async () =>
{
    while (!cts.IsCancellationRequested)
    {
        HttpListenerContext ctx; try { ctx = await listener.GetContextAsync(); } catch { break; }
        try
        {
            var path = ctx.Request.Url!.AbsolutePath; string body;
            using (var reader = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) body = await reader.ReadToEndAsync();
            string response = "";
            if (path == "/") { response = html.Replace("__MS__", ((seconds - 3) * 1000).ToString()); ctx.Response.ContentType = "text/html; charset=utf-8"; }
            else if (path == "/offer") response = await peer.AnswerAsync(body, Array.Empty<IceServer>(), false, default);
            else if (path == "/candidate") { var n = System.Text.Json.Nodes.JsonNode.Parse(body)!; peer.AddRemoteCandidate(n["candidate"]!.GetValue<string>(), n["sdpMid"]?.GetValue<string>(), n["sdpMLineIndex"]?.GetValue<int>()); }
            else if (path == "/candidates") { var list = new List<string>(); while (candidates.TryDequeue(out var c)) list.Add(c); response = "[" + string.Join(",", list) + "]"; }
            else if (path == "/report") { report.TrySetResult(body); }
            var bytes = Encoding.UTF8.GetBytes(response); ctx.Response.OutputStream.Write(bytes); ctx.Response.Close();
        }
        catch (Exception e) { Console.WriteLine("http: " + e.Message); try { ctx.Response.StatusCode = 500; ctx.Response.Close(); } catch { } }
    }
});

var process = Process.Start(new ProcessStartInfo(browser, $"--headless=new --disable-gpu --autoplay-policy=no-user-gesture-required --disable-features=WebRtcHideLocalIpsWithMdns --user-data-dir=\"{Path.Combine(Path.GetTempPath(), "uw-harness-profile")}\" --no-first-run {prefix}") { UseShellExecute = false })!;
Console.WriteLine("navegador iniciado (pid " + process.Id + ")");
await opened.Task.WaitAsync(TimeSpan.FromSeconds(30));
Console.WriteLine("canal de dados aberto; transmitindo a tela por " + seconds + " s");
var sw = Stopwatch.StartNew(); long totalBytes = 0; var frames = 0; var cpu0 = Process.GetCurrentProcess().TotalProcessorTime;
var nullRaw = 0; var zeroSend = 0; peer.StateChanged += s => Console.WriteLine("peer: " + s); var levels = new SortedSet<int>(); var kbpsSeen = new List<int>();
while (sw.Elapsed < TimeSpan.FromSeconds(seconds) && !report.Task.IsCompleted)
{
    var target = quality.Current();
    var raw = capture.CaptureRaw(0, target.Width);
    if (raw is null) nullRaw++; if (raw is not null) { var n = peer.SendVideo(raw, target.Kbps, target.Fps); if (n == 0) zeroSend++; if (n > 0) { totalBytes += n; frames++; } levels.Add(quality.Level); kbpsSeen.Add(target.Kbps); }
    await Task.Delay(1000 / Math.Max(1, target.Fps));
}
var json = await Task.WhenAny(report.Task, Task.Delay(8000)) == report.Task ? report.Task.Result : "(sem relatório do navegador)";
var cpu = (Process.GetCurrentProcess().TotalProcessorTime - cpu0).TotalMilliseconds / sw.ElapsedMilliseconds / Environment.ProcessorCount * 100;
Console.WriteLine("RELATORIO_NAVEGADOR " + json);
Console.WriteLine($"DIAG raw_nulos={nullRaw} envio_zero={zeroSend} codec={peer.VideoCodec} ice={peer.Stats().IceState} erro={peer.LastVideoError}");
Console.WriteLine($"ENVIO quadros={frames} kbps={totalBytes * 8 / 1000 / Math.Max(1, (int)sw.Elapsed.TotalSeconds)} cpu_agente={cpu:F1}% niveis={string.Join(",", levels)} kbps_alvo_min={(kbpsSeen.Count > 0 ? kbpsSeen.Min() : 0)}");
foreach (var line in rxLog.TakeLast(3)) Console.WriteLine("RX " + line);
cts.Cancel(); listener.Stop();
try { process.Kill(true); } catch { }
await peer.DisposeAsync(); capture.Dispose();
return json.Contains("\"framesDecoded\"") ? 0 : 1;
