namespace UnionWorld.Agent.Core;

public sealed record PresenceDay(DateOnly Day, int OnlineSeconds, int ActiveSeconds, int IdleSeconds, int LockedSeconds, IReadOnlyDictionary<string, int> Apps);

/// <summary>
/// Acumula, por dia local, o tempo online/ativo/ocioso/bloqueado. Intervalos maiores que <c>maxGapSeconds</c>
/// (suspensão, hibernação, agente parado) não contam como online: o computador não estava sendo observado.
/// Nenhum evento individual é guardado, só totais do dia.
/// </summary>
public sealed class PresenceAccumulator(TimeZoneInfo? zone = null, int maxGapSeconds = 180, int maxApps = 20)
{
    readonly TimeZoneInfo tz = zone ?? TimeZoneInfo.Local;
    readonly Dictionary<string, int> apps = new(StringComparer.OrdinalIgnoreCase);
    DateTimeOffset? last;
    DateOnly day;
    double online, active, idle, locked;

    DateTime Wall(DateTimeOffset value) => TimeZoneInfo.ConvertTime(value, tz).DateTime;

    public void Tick(DateTimeOffset now, bool isLocked, int idleSeconds, int idleThresholdSeconds, string? foregroundApp)
    {
        var nowWall = Wall(now);
        if (last is null) { last = now; day = DateOnly.FromDateTime(nowWall); return; }
        var elapsed = (now - last.Value).TotalSeconds;
        if (elapsed <= 0) { last = now; return; }
        if (elapsed > maxGapSeconds) { Roll(DateOnly.FromDateTime(nowWall)); last = now; return; }

        // Divide o intervalo na virada do dia local (horário de parede).
        var cursor = Wall(last.Value);
        while (cursor.Date < nowWall.Date)
        {
            var midnight = cursor.Date.AddDays(1);
            Add((midnight - cursor).TotalSeconds, isLocked, idleSeconds, idleThresholdSeconds, foregroundApp);
            Roll(DateOnly.FromDateTime(midnight));
            cursor = midnight;
        }
        Roll(DateOnly.FromDateTime(nowWall));
        Add((nowWall - cursor).TotalSeconds, isLocked, idleSeconds, idleThresholdSeconds, foregroundApp);
        last = now;
    }

    void Add(double seconds, bool isLocked, int idleSeconds, int threshold, string? app)
    {
        if (seconds <= 0) return;
        online += seconds;
        if (isLocked) { locked += seconds; return; }
        if (idleSeconds >= threshold) { idle += seconds; return; }
        active += seconds;
        if (!string.IsNullOrWhiteSpace(app) && (apps.ContainsKey(app) || apps.Count < maxApps))
            apps[app] = apps.GetValueOrDefault(app) + (int)Math.Round(seconds);
    }

    void Roll(DateOnly target)
    {
        if (target == day) return;
        online = active = idle = locked = 0; apps.Clear(); day = target;
    }

    public PresenceDay? Snapshot() => last is null ? null :
        new PresenceDay(day, (int)online, (int)active, (int)idle, (int)locked, new Dictionary<string, int>(apps));
}
