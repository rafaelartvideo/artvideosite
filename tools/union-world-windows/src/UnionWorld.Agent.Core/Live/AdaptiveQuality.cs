namespace UnionWorld.Agent.Core.Live;

/// <summary>Perfis que o visualizador pode pedir. Thumb é a miniatura econômica; Auto segue a qualidade definida pela empresa.</summary>
public enum LiveProfile { Thumb, Normal, Full, Auto, Economy, High, Max }

/// <summary>Limites da política da empresa para a transmissão (vêm do banco; o aplicativo nunca ultrapassa). MaxWidth 0 = resolução nativa.</summary>
public sealed record LiveLimits(int MaxFps, int MaxWidth, int Quality, int MaxKbps)
{
    public static LiveLimits Default { get; } = new(5, 1280, 55, 1500);
    public string Codec { get; init; } = "auto";          // auto | h264 | vp8
    public string Preset { get; init; } = "normal";       // economy | normal | high | max
    public bool HardwareAcceleration { get; init; } = true;
    public bool Adaptive { get; init; } = true;
    public NoticeMode Notice { get; init; } = NoticeMode.Full;
    public string Capture { get; init; } = CaptureMechanisms.Auto;  // auto | wgc | dxgi | gdi

    public static NoticeMode ParseNotice(string? value) => value switch { "discreet" => NoticeMode.Discreet, "off" => NoticeMode.Off, _ => NoticeMode.Full };
}

/// <summary>Parâmetros de captura/codificação do próximo quadro.</summary>
public sealed record LiveTarget(int Fps, int Width, int Quality, int Kbps = 0);

/// <summary>
/// Define quadros, largura e taxa de bits a partir do perfil, do pedido do visualizador e da resolução da tela, sempre dentro dos limites da
/// empresa. Com a adaptação ligada, reduz quando a rede não acompanha (primeiro a taxa de bits, depois os quadros, por fim a largura) e sobe
/// de volta com calma; desligada, mantém o que foi configurado. A taxa de bits depende da resolução e dos quadros: tela pequena ou parada
/// não usa o teto.
/// </summary>
public sealed class AdaptiveQuality
{
    readonly LiveLimits limits;
    LiveProfile profile;
    int level; // 0 = sem redução; cada nível reduz um passo
    int goodStreak;
    int sourceWidth = 1920, sourceHeight = 1080;
    int requestedFps, requestedWidth;

    public AdaptiveQuality(LiveLimits limits, LiveProfile profile = LiveProfile.Auto) { this.limits = limits; this.profile = profile; }

    public const int MaxLevel = 8;
    public LiveProfile Profile => profile;
    public int Level => level;

    public void SetProfile(LiveProfile value) { profile = value; level = 0; goodStreak = 0; }

    /// <summary>Resolução física do monitor transmitido.</summary>
    public void SetSource(int width, int height) { if (width > 0 && height > 0) { sourceWidth = width; sourceHeight = height; } }

    /// <summary>Pedido do visualizador durante a sessão (0 = sem preferência). Nunca passa dos limites da empresa.</summary>
    public void Request(int fps, int width, LiveProfile? preset)
    {
        requestedFps = Math.Max(0, fps); requestedWidth = Math.Max(0, width);
        if (preset is { } p) profile = p;
        level = 0; goodStreak = 0;
    }

    string Preset => profile switch
    {
        LiveProfile.Economy => "economy", LiveProfile.Normal => "normal", LiveProfile.High => "high", LiveProfile.Max => "max", _ => limits.Preset,
    };

    static double BitsPerPixel(string preset) => preset switch { "economy" => 0.04, "high" => 0.10, "max" => 0.15, _ => 0.07 };

    public LiveTarget Current()
    {
        if (profile == LiveProfile.Thumb)
        {
            var thumbKbps = Math.Clamp((int)(120 * Math.Pow(0.75, level)), 80, limits.MaxKbps);
            return new LiveTarget(Math.Min(limits.MaxFps, 1), Math.Min(Cap(limits.MaxWidth), 360), Math.Min(limits.Quality, 40), thumbKbps);
        }
        var preset = Preset;
        var fps = requestedFps > 0 ? Math.Min(requestedFps, limits.MaxFps) : limits.MaxFps;
        var width = Math.Min(Cap(limits.MaxWidth), sourceWidth);
        if (requestedWidth > 0) width = Math.Min(width, requestedWidth);
        if (preset == "economy") { fps = Math.Min(fps, 15); width = Math.Min(width, 1280); }
        var quality = preset switch { "economy" => Math.Min(limits.Quality, 45), "high" or "max" => limits.Quality, _ => Math.Min(limits.Quality, 55) };

        var steps = limits.Adaptive ? level : 0;
        // níveis 1-3: taxa de bits (e qualidade do JPEG); 4-5: quadros; 6-8: largura
        quality = Math.Max(25, quality - 8 * Math.Min(steps, 3));
        fps = Math.Max(1, (int)Math.Ceiling(fps * Math.Pow(0.5, Math.Clamp(steps - 3, 0, 2))));
        width = Math.Max(Math.Min(320, width), (int)(width * Math.Pow(0.8, Math.Clamp(steps - 5, 0, 3))));

        var height = (long)width * sourceHeight / Math.Max(1, sourceWidth);
        var kbps = BitsPerPixel(preset) * width * height * fps / 1000.0;
        kbps = Math.Max(kbps, 300) * Math.Pow(0.75, Math.Min(steps, 5));
        return new LiveTarget(fps, width & ~1, quality, Math.Clamp((int)kbps, Math.Min(80, limits.MaxKbps), limits.MaxKbps));
    }

    static int Cap(int maxWidth) => maxWidth <= 0 ? 7680 : maxWidth;

    /// <summary>Relatório do visualizador de vídeo (perda, jitter e latência medidos no navegador).</summary>
    /// <param name="steady">Falso quando os quadros saem em ritmo irregular: aí o jitter medido não diz nada sobre a rede.</param>
    public void ObserveVideo(double loss, double jitterMs, double rttMs, bool steady = true)
    {
        if (!steady) jitterMs = 0;
        var congested = loss > 0.03 || jitterMs > 200 || rttMs > 700;
        if (congested) { goodStreak = 0; if (level < MaxLevel) level++; return; }
        if (loss < 0.005 && jitterMs < 120 && level > 0 && ++goodStreak >= 3) { level--; goodStreak = 0; }
    }

    /// <param name="ackLatencyMs">Tempo entre enviar um quadro e receber a confirmação.</param>
    /// <param name="kbps">Banda média enviada nos últimos segundos.</param>
    public void Observe(double ackLatencyMs, double kbps)
    {
        var target = Current();
        var frameBudgetMs = 1000.0 / Math.Max(1, target.Fps);
        var congested = ackLatencyMs > Math.Max(400, frameBudgetMs * 2.5) || kbps > limits.MaxKbps * 1.1;
        if (congested)
        {
            goodStreak = 0;
            if (level < MaxLevel) level++;
            return;
        }
        if (ackLatencyMs < Math.Max(150, frameBudgetMs) && kbps < limits.MaxKbps * 0.7 && level > 0 && ++goodStreak >= 12) { level--; goodStreak = 0; }
    }
}
