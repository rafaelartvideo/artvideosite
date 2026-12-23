using UnionWorld.Agent.Core;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class PresenceAccumulatorTests
{
    static readonly TimeZoneInfo Utc = TimeZoneInfo.Utc;
    static DateTimeOffset At(string iso) => DateTimeOffset.Parse(iso);

    [Fact]
    public void Classifica_ativo_ocioso_e_bloqueado_sem_contar_duas_vezes()
    {
        var acc = new PresenceAccumulator(Utc);
        acc.Tick(At("2026-12-23T10:00:00Z"), false, 0, 300, "chrome");
        acc.Tick(At("2026-12-23T10:00:15Z"), false, 5, 300, "chrome");   // ativo 15
        acc.Tick(At("2026-12-23T10:00:30Z"), false, 400, 300, "chrome"); // ocioso 15
        acc.Tick(At("2026-12-23T10:00:45Z"), true, 500, 300, null);      // bloqueado 15
        var day = acc.Snapshot()!;
        Assert.Equal(45, day.OnlineSeconds);
        Assert.Equal(15, day.ActiveSeconds);
        Assert.Equal(15, day.IdleSeconds);
        Assert.Equal(15, day.LockedSeconds);
        Assert.Equal(day.OnlineSeconds, day.ActiveSeconds + day.IdleSeconds + day.LockedSeconds);
        Assert.Equal(15, day.Apps["chrome"]);
    }

    [Fact]
    public void Intervalo_longo_suspensao_nao_conta_como_online()
    {
        var acc = new PresenceAccumulator(Utc, maxGapSeconds: 180);
        acc.Tick(At("2026-12-23T10:00:00Z"), false, 0, 300, null);
        acc.Tick(At("2026-12-23T10:00:15Z"), false, 0, 300, null);
        acc.Tick(At("2026-12-23T12:00:00Z"), false, 0, 300, null); // computador dormiu
        Assert.Equal(15, acc.Snapshot()!.OnlineSeconds);
    }

    [Fact]
    public void Virada_do_dia_divide_o_intervalo_e_zera_os_totais()
    {
        var acc = new PresenceAccumulator(Utc);
        acc.Tick(At("2026-12-23T23:59:50Z"), false, 0, 300, null);
        acc.Tick(At("2026-12-24T00:00:10Z"), false, 0, 300, null); // 10 s em 23/12 e 10 s em 24/12
        var day = acc.Snapshot()!;
        Assert.Equal(new DateOnly(2026, 12, 24), day.Day);
        Assert.Equal(10, day.OnlineSeconds);
    }

    [Fact]
    public void Relogio_voltando_nao_gera_tempo_negativo()
    {
        var acc = new PresenceAccumulator(Utc);
        acc.Tick(At("2026-12-23T10:00:00Z"), false, 0, 300, null);
        acc.Tick(At("2026-12-23T10:00:15Z"), false, 0, 300, null);
        acc.Tick(At("2026-12-23T09:59:00Z"), false, 0, 300, null);
        Assert.Equal(15, acc.Snapshot()!.OnlineSeconds);
    }

    [Fact]
    public void Limita_a_quantidade_de_aplicativos()
    {
        var acc = new PresenceAccumulator(Utc, maxApps: 2);
        var t = At("2026-12-23T10:00:00Z");
        acc.Tick(t, false, 0, 300, "a");
        foreach (var app in new[] { "a", "b", "c", "a" }) { t = t.AddSeconds(10); acc.Tick(t, false, 0, 300, app); }
        Assert.Equal(2, acc.Snapshot()!.Apps.Count);
        Assert.DoesNotContain("c", acc.Snapshot()!.Apps.Keys);
    }
}
