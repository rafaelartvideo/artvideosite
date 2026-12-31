using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class CaptureMechanismTests
{
    [Theory]
    [InlineData(BorderlessState.Allowed)]
    [InlineData(BorderlessState.Pending)]
    // Negada a captura sem borda, o automático continua no WGC (com borda): não troca de mecanismo para escapar da negativa.
    [InlineData(BorderlessState.Denied)]
    public void Automatico_usa_wgc_quando_o_windows_tem_a_api_sem_borda(BorderlessState state) =>
        Assert.Equal(new[] { "wgc", "dxgi", "gdi" }, CaptureSelection.Order("auto", state));

    [Fact]
    public void Automatico_no_windows_10_prefere_dxgi_que_nao_desenha_borda() =>
        Assert.Equal(new[] { "dxgi", "wgc", "gdi" }, CaptureSelection.Order("auto", BorderlessState.Unsupported));

    [Theory]
    [InlineData("wgc", "wgc,dxgi,gdi")]
    [InlineData("dxgi", "dxgi,wgc,gdi")]
    [InlineData("gdi", "gdi")]
    [InlineData("qualquer", "wgc,dxgi,gdi")]
    [InlineData(null, "wgc,dxgi,gdi")]
    public void Escolha_da_empresa_vai_primeiro_com_reserva(string? preference, string expected) =>
        Assert.Equal(expected, string.Join(",", CaptureSelection.Order(preference, BorderlessState.Allowed)));

    [Fact]
    public void Mecanismo_que_falha_descansa_e_volta_a_ser_tentado()
    {
        var now = DateTimeOffset.UnixEpoch;
        var health = new CaptureHealth(() => now);
        bool Later(string key) { now += TimeSpan.FromSeconds(1); return health.Failed(key); }
        Assert.False(Later("dxgi:0"));
        for (var i = 0; i < 10; i++) Assert.False(health.Failed("dxgi:0")); // rajada: conta uma vez
        Assert.False(Later("dxgi:0"));
        Assert.True(health.Usable("dxgi:0"));
        Assert.True(Later("dxgi:0"));
        Assert.False(health.Usable("dxgi:0"));
        Assert.True(health.Usable("dxgi:1"));
        now += TimeSpan.FromMinutes(2);
        Assert.True(health.Usable("dxgi:0"));
        Later("dxgi:0"); Later("dxgi:0"); health.Succeeded("dxgi:0");
        Assert.False(Later("dxgi:0")); // um sucesso zera a contagem
    }

    [Fact]
    public void Politica_entrega_o_mecanismo_em_v2_e_ignora_valor_desconhecido()
    {
        LiveLimits Parse(string value) => LiveLimitsParser.Parse(new JsonObject { ["v2"] = new JsonObject { ["capture"] = value } }, LiveLimits.Default);
        Assert.Equal("dxgi", Parse("dxgi").Capture);
        Assert.Equal("auto", Parse("nvfbc").Capture);
        Assert.Equal("auto", LiveLimitsParser.Parse(new JsonObject { ["max_fps"] = 10 }, LiveLimits.Default).Capture); // servidor anterior
    }

    [Fact]
    public void Estatisticas_informam_o_mecanismo_efetivo_e_a_borda()
    {
        var with = JsonNode.Parse(ControlMessages.Stats(1, 2, 3, 4, "direct", 5, new CaptureState("dxgi", "dxgi", null, false)))!;
        Assert.Equal("dxgi", with["capture"]!.GetValue<string>());
        Assert.False(with["border"]!.GetValue<bool>());
        Assert.Null(JsonNode.Parse(ControlMessages.Stats(1, 2, 3, 4, "direct", 5))!["capture"]);
    }

    static byte[] Run(int width, int height, byte[] frame, CursorShape shape, int x, int y, out byte[] restored)
    {
        var overlay = new CursorOverlay();
        var copy = (byte[])frame.Clone(); byte[] drawn;
        unsafe
        {
            fixed (byte* p = copy)
            {
                overlay.Draw((IntPtr)p, width, height, width * 4, shape, x, y);
                drawn = (byte[])copy.Clone();
                overlay.Restore((IntPtr)p, width * 4);
            }
        }
        restored = copy;
        return drawn;
    }

    static byte[] Gray(int width, int height) => Enumerable.Repeat((byte)100, width * height * 4).ToArray();

    [Fact]
    public void Cursor_colorido_e_desenhado_cortado_na_borda_e_depois_desfeito()
    {
        var white = Enumerable.Repeat((byte)255, 2 * 2 * 4).ToArray();
        var frame = Gray(4, 4);
        var drawn = Run(4, 4, frame, new CursorShape(CursorKind.Color, 2, 2, 8, white), 3, 3, out var restored);
        Assert.Equal(255, drawn[(3 * 4 + 3) * 4]);
        Assert.Equal(1, Enumerable.Range(0, 16).Count(i => drawn[i * 4] != 100));
        Assert.Equal(frame, restored);
        Assert.Equal(frame, Run(4, 4, frame, new CursorShape(CursorKind.Color, 2, 2, 8, white), 10, -10, out _)); // fora da tela
    }

    [Fact]
    public void Cursor_monocromatico_usa_as_mascaras_and_e_xor()
    {
        // 8x1: ponto 0 preto, 1 branco, 2 transparente, 3 inverte.
        var shape = new CursorShape(CursorKind.Monochrome, 8, 2, 1, new byte[] { 0b0011_1111, 0b0101_0000 });
        var drawn = Run(8, 1, Gray(8, 1), shape, 0, 0, out _);
        Assert.Equal(new byte[] { 0, 255, 100, 155 }, new[] { drawn[0], drawn[4], drawn[8], drawn[12] });
    }

    [Fact]
    public void Cursor_mascarado_copia_ou_inverte_conforme_o_alfa()
    {
        var shape = new CursorShape(CursorKind.MaskedColor, 2, 1, 8, new byte[] { 10, 20, 30, 0, 255, 255, 255, 255 });
        var drawn = Run(2, 1, Gray(2, 1), shape, 0, 0, out _);
        Assert.Equal(new byte[] { 10, 20, 30, 100, 155, 155, 155, 100 }, drawn);
    }

    [Theory]
    // Origem 3x2: 1 2 3 / 4 5 6
    [InlineData(90, "4,1,5,2,6,3")]
    [InlineData(180, "6,5,4,3,2,1")]
    [InlineData(270, "3,6,2,5,1,4")]
    public void Monitor_em_retrato_e_girado_no_sentido_do_windows(int degrees, string expected)
    {
        var source = new uint[] { 1, 2, 3, 4, 5, 6 };
        var target = new uint[6];
        unsafe { fixed (uint* s = source) fixed (uint* t = target) FrameRotation.Rotate((IntPtr)s, 3, 2, 12, degrees, (IntPtr)t); }
        Assert.Equal(expected, string.Join(",", target));
        Assert.Equal(degrees == 180 ? (3, 2) : (2, 3), FrameRotation.Size(3, 2, degrees));
    }
}
