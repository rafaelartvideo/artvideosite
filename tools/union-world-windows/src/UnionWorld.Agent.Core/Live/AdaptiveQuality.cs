namespace UnionWorld.Agent.Core.Live;

public enum LiveProfile { Thumb, Normal, Full }

/// <summary>Limites da política da empresa para a transmissão (vêm do banco; o aplicativo nunca ultrapassa).</summary>
public sealed record LiveLimits(int MaxFps, int MaxWidth, int Quality, int MaxKbps)
{
    public static LiveLimits Default { get; } = new(5, 1280, 55, 1500);
}

/// <summary>Parâmetros de captura/codificação do próximo quadro.</summary>
public sealed record LiveTarget(int Fps, int Width, int Quality, int Kbps = 0);

/// <summary>
/// Ajuste adaptativo: parte do perfil (miniatura econômica ou tela ampliada) dentro dos limites da empresa e reduz
/// quando a rede não acompanha (latência do confirmador alta ou banda acima do teto), subindo de volta com calma.
/// Reduz primeiro a qualidade JPEG, depois a largura, por fim a taxa de quadros.
/// </summary>
public sealed class AdaptiveQuality
{
    readonly LiveLimits limits;
    LiveProfile profile;
    int level; // 0 = sem redução; cada nível reduz um passo
    int goodStreak;

    public AdaptiveQuality(LiveLimits limits, LiveProfile profile = LiveProfile.Normal) { this.limits = limits; this.profile = profile; }

    public const int MaxLevel = 8;
    public LiveProfile Profile => profile;
    public int Level => level;

    public void SetProfile(LiveProfile value) { profile = value; level = 0; goodStreak = 0; }

    LiveTarget Base() => profile switch
    {
        LiveProfile.Thumb => new LiveTarget(Math.Min(limits.MaxFps, 1), Math.Min(limits.MaxWidth, 360), Math.Min(limits.Quality, 40)),
        LiveProfile.Normal => new LiveTarget(Math.Min(limits.MaxFps, 4), Math.Min(limits.MaxWidth, 960), Math.Min(limits.Quality, 55)),
        _ => new LiveTarget(limits.MaxFps, limits.MaxWidth, limits.Quality),
    };

    public LiveTarget Current()
    {
        var b = Base();
        // níveis 1-3: qualidade; 4-6: largura; 7-8: taxa de quadros
        var quality = Math.Max(25, b.Quality - 8 * Math.Min(level, 3));
        var width = Math.Max(320, (int)(b.Width * Math.Pow(0.8, Math.Clamp(level - 3, 0, 3))));
        var fps = Math.Max(1, (int)Math.Ceiling(b.Fps * Math.Pow(0.6, Math.Clamp(level - 6, 0, 2))));
        // Vídeo: a taxa de bits-alvo parte do perfil (miniatura econômica, tela ampliada) e cai com a congestão antes da largura e dos quadros.
        var kbpsBase = profile switch { LiveProfile.Thumb => 120, LiveProfile.Normal => Math.Min(limits.MaxKbps, 700), _ => limits.MaxKbps };
        var kbps = Math.Clamp((int)(kbpsBase * Math.Pow(0.75, level)), 80, limits.MaxKbps);
        return new LiveTarget(fps, width & ~1, quality, kbps);
    }

    /// <summary>Relatório do visualizador de vídeo (perda, jitter e latência medidos no navegador).</summary>
    public void ObserveVideo(double loss, double jitterMs, double rttMs)
    {
        var congested = loss > 0.03 || jitterMs > 200 || rttMs > 700;
        if (congested) { goodStreak = 0; if (level < MaxLevel) level++; return; }
        if (loss < 0.005 && jitterMs < 120 && level > 0 && ++goodStreak >= 6) { level--; goodStreak = 0; }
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
        if (ackLatencyMs < frameBudgetMs && kbps < limits.MaxKbps * 0.7 && level > 0 && ++goodStreak >= 12) { level--; goodStreak = 0; }
    }
}
