using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using UnionWorld.Agent.Core;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class CaptureSchedulerTests
{
    static ScreenSync Policy(bool enabled = true) => ScreenSync.Off with { CaptureEnabled = enabled, CaptureIntervalSeconds = 60 };

    [Fact]
    public async Task Desativada_ou_bloqueada_nao_captura_nada()
    {
        var gateway = new FakeGateway(); var screen = new FakeScreen(); var clock = new FakeClock();
        var scheduler = new CaptureScheduler(gateway, screen, clock);
        await scheduler.TickAsync(Policy(false), false, default);
        clock.Now = clock.Now.AddMinutes(10);
        await scheduler.TickAsync(Policy(true), true, default);
        Assert.Equal(0, screen.Captures); Assert.Empty(gateway.Uploads);
    }

    [Fact]
    public async Task Habilitada_envia_uma_captura_por_monitor_no_intervalo()
    {
        var gateway = new FakeGateway(); var screen = new FakeScreen(); var clock = new FakeClock();
        var scheduler = new CaptureScheduler(gateway, screen, clock);
        await scheduler.TickAsync(Policy(), false, default); // arma o primeiro prazo (aleatório curto)
        clock.Now = clock.Now.AddSeconds(31);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Equal(2, gateway.Uploads.Count);
        Assert.All(gateway.Uploads, u => { Assert.True(u.Size >= 1000); Assert.Contains("taken_at", u.Meta); });
        clock.Now = clock.Now.AddSeconds(20);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Equal(2, gateway.Uploads.Count); // ainda dentro do intervalo
    }

    [Fact]
    public async Task Recusa_do_servidor_adia_sem_insistir()
    {
        var gateway = new FakeGateway { UploadResult = () => JsonNode.Parse("""{"ok":false,"reason":"storage_limit"}""") as JsonObject };
        var screen = new FakeScreen(); var clock = new FakeClock();
        var scheduler = new CaptureScheduler(gateway, screen, clock);
        await scheduler.TickAsync(Policy(), false, default);
        clock.Now = clock.Now.AddSeconds(31);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Single(gateway.Uploads);
        clock.Now = clock.Now.AddMinutes(5);
        await scheduler.TickAsync(Policy(), false, default);
        Assert.Single(gateway.Uploads); // cota cheia: espera 15 min
        Assert.Contains("storage_limit", scheduler.LastResult);
    }
}
