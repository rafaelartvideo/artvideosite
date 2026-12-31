using System.Diagnostics;

namespace UnionWorld.Agent.Core.Live;

public sealed record PumpSettings(int Monitor, int Width, int Fps, int Kbps);

public sealed record PumpMetrics(int Fps, int Kbps, int Width, int Height, double CaptureMs, double EncodeMs, long Dropped, long Sent, string Encoder, bool Hardware);

/// <summary>
/// Captura e codificação em duas threads. A captura entrega sempre o quadro mais novo numa única posição: se a codificação ou a rede não
/// acompanharem, quadros antigos são descartados em vez de enfileirados (a latência não cresce). Tela parada gera no máximo um quadro por
/// segundo, sem duplicar quadros para aparentar taxa maior.
/// </summary>
public sealed class VideoPump : IDisposable
{
    readonly IScreenCapture screen;
    readonly IRtcPeer peer;
    readonly IVideoEncoderFactory encoders;
    readonly string codec;
    readonly bool allowHardware;
    readonly Action<string> log;
    readonly object gate = new();
    readonly SemaphoreSlim ready = new(0, 1);
    readonly CancellationTokenSource stop = new();
    VideoFrame capturing, pending, encoding;
    bool hasPending, keyFrameWanted = true;
    int monitorGeneration, pendingGeneration, sentGeneration = -1;
    PumpSettings settings;
    Thread? captureThread, encodeThread;
    readonly Queue<(long At, int Bytes)> window = new();
    double captureMs, encodeMs;
    long dropped, sent;
    int width, height, failures;
    string encoderName = ""; bool hardware;
    readonly Stopwatch clock = Stopwatch.StartNew();

    /// <summary>A codificação falhou de vez (o chamador encerra a sessão).</summary>
    public event Action<string>? Failed;
    public TimeSpan KeyFrameEvery { get; init; } = TimeSpan.FromSeconds(4);
    public TimeSpan IdleRefresh { get; init; } = TimeSpan.FromSeconds(1);
    public static readonly TimeSpan MaxSampleDuration = TimeSpan.FromSeconds(10);

    public VideoPump(IScreenCapture screen, IRtcPeer peer, IVideoEncoderFactory encoders, string codec, bool allowHardware, PumpSettings settings, Action<string>? log = null)
    {
        this.screen = screen; this.peer = peer; this.encoders = encoders; this.codec = codec; this.allowHardware = allowHardware; this.settings = settings; this.log = log ?? (_ => { });
        var layout = encoders.LayoutFor(codec);
        capturing = new VideoFrame(layout); pending = new VideoFrame(layout); encoding = new VideoFrame(layout);
    }

    public void Start()
    {
        captureThread = new Thread(CaptureLoop) { IsBackground = true, Name = "uw-capture", Priority = ThreadPriority.AboveNormal };
        encodeThread = new Thread(EncodeLoop) { IsBackground = true, Name = "uw-encode" };
        captureThread.Start(); encodeThread.Start();
    }

    public void Update(PumpSettings value)
    {
        lock (gate)
        {
            if (value.Monitor != settings.Monitor) { monitorGeneration++; keyFrameWanted = true; }
            settings = value;
        }
    }

    // A seleção só é confirmada depois da primeira amostra do monitor atual.
    public bool HasSentCurrentMonitor { get { lock (gate) return sentGeneration == monitorGeneration; } }

    public void RequestKeyFrame() { lock (gate) keyFrameWanted = true; }

    public PumpMetrics Metrics()
    {
        lock (gate)
        {
            var now = clock.ElapsedMilliseconds;
            while (window.Count > 0 && now - window.Peek().At > 4000) window.Dequeue();
            var span = Math.Clamp(now, 1000, 4000) / 1000.0;
            return new PumpMetrics((int)Math.Round(window.Count / span), (int)(window.Sum(x => (long)x.Bytes) * 8 / 1000 / span), width, height,
                Math.Round(captureMs, 1), Math.Round(encodeMs, 1), dropped, sent, encoderName, hardware);
        }
    }

    void CaptureLoop()
    {
        using var delay = new PreciseDelay();
        var next = clock.Elapsed; var lastPublished = TimeSpan.FromSeconds(-10); int lastPublishedGeneration = -1;
        try
        {
            while (!stop.IsCancellationRequested)
            {
                PumpSettings s; int generation; lock (gate) { s = settings; generation = monitorGeneration; }
                var interval = TimeSpan.FromSeconds(1.0 / Math.Clamp(s.Fps, 1, 60));
                var started = clock.Elapsed;
                var ok = screen.CaptureInto(s.Monitor, s.Width, capturing, out var changed);
                var took = (clock.Elapsed - started).TotalMilliseconds;
                if (ok && (changed || generation != lastPublishedGeneration || started - lastPublished >= IdleRefresh))
                {
                    lock (gate)
                    {
                        // Um quadro capturado antes de uma troca não pode ocupar o buffer do novo monitor.
                        if (generation == monitorGeneration)
                        {
                            captureMs = captureMs == 0 ? took : captureMs * 0.9 + took * 0.1;
                            if (hasPending) dropped++;
                            (capturing, pending) = (pending, capturing);
                            pendingGeneration = generation;
                            if (!hasPending) { hasPending = true; ready.Release(); }
                            lastPublished = started; lastPublishedGeneration = generation;
                        }
                    }
                }
                // Ritmo fixo: se atrasou, recomeça a partir de agora (não tenta "recuperar" quadros em rajada).
                next += interval;
                var now = clock.Elapsed;
                if (next <= now) next = now; else delay.Wait(next - now);
            }
        }
        catch (Exception e) when (e is not OutOfMemoryException) { log("captura: " + e.GetType().Name + " " + e.Message); Failed?.Invoke("capture_failed"); }
    }

    void EncodeLoop()
    {
        IVideoEncoder? encoder = null;
        var lastKey = TimeSpan.Zero; var lastSend = TimeSpan.FromSeconds(-1); var encoderKbps = 0; var encoderFps = 0;
        try
        {
            while (!stop.IsCancellationRequested)
            {
                try { ready.Wait(stop.Token); } catch (OperationCanceledException) { break; }
                PumpSettings s; bool key; int generation;
                lock (gate)
                {
                    if (!hasPending) continue;
                    (pending, encoding) = (encoding, pending); hasPending = false;
                    generation = pendingGeneration;
                    if (generation != monitorGeneration) { dropped++; continue; }
                    s = settings; key = keyFrameWanted; keyFrameWanted = false;
                }
                var frame = encoding;
                var now = clock.Elapsed;
                // Mudança de tamanho, de quadros ou de taxa bem diferente pede um codificador novo (o ajuste fino de taxa é feito no próprio).
                if (encoder is null || frame.Width != width || frame.Height != height || encoderFps != s.Fps)
                {
                    encoder?.Dispose(); encoder = null;
                    encoder = encoders.Create(codec, allowHardware, frame.Width, frame.Height, s.Fps, s.Kbps);
                    encoderKbps = s.Kbps; encoderFps = s.Fps; key = true;
                    lock (gate) { width = frame.Width; height = frame.Height; encoderName = encoder.Name; hardware = encoder.Hardware; }
                }
                encoderKbps = s.Kbps;
                if (now - lastKey >= KeyFrameEvery) key = true;
                var data = encoder.Encode(frame, encoderKbps, s.Fps, key);
                var took = (clock.Elapsed - now).TotalMilliseconds;
                if (data.Length == 0)
                {
                    // Codificadores podem reter os primeiros quadros; muitos seguidos sem saída é falha.
                    lock (gate) { if (generation != monitorGeneration) continue; }
                    if (++failures > 90) { Failed?.Invoke("encoder_failed"); break; }
                    if (key) lock (gate) keyFrameWanted = true;
                    continue;
                }
                failures = 0;
                if (key) lastKey = now;
                var sendAt = clock.Elapsed;
                var duration = sendAt - lastSend; lastSend = sendAt;
                // O intervalo real vai para o carimbo de tempo do vídeo: com a tela parada ele passa de 1 s e não pode virar 1/30 s.
                if (duration <= TimeSpan.Zero) duration = TimeSpan.FromSeconds(1.0 / Math.Max(1, s.Fps));
                else if (duration > MaxSampleDuration) duration = MaxSampleDuration;
                lock (gate)
                {
                    if (generation != monitorGeneration) { dropped++; continue; }
                    var bytes = peer.SendSample(data, duration);
                    if (bytes <= 0) { keyFrameWanted = true; continue; }
                    sentGeneration = generation;
                    encodeMs = encodeMs == 0 ? took : encodeMs * 0.9 + took * 0.1;
                    sent++;
                    var at = clock.ElapsedMilliseconds; window.Enqueue((at, bytes));
                    while (window.Count > 0 && at - window.Peek().At > 4000) window.Dequeue();
                }
            }
        }
        catch (Exception e) when (e is not OutOfMemoryException) { log("codificador: " + e.GetType().Name + " " + e.Message); Failed?.Invoke("encoder_failed"); }
        finally { try { encoder?.Dispose(); } catch (Exception) { } }
    }

    public void Dispose()
    {
        stop.Cancel();
        captureThread?.Join(TimeSpan.FromSeconds(3));
        encodeThread?.Join(TimeSpan.FromSeconds(3));
    }
}
