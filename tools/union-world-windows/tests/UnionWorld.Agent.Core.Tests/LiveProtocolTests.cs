using System.Text.Json.Nodes;
using UnionWorld.Agent.Core.Live;
using Xunit;

namespace UnionWorld.Agent.Core.Tests;

public class LiveProtocolTests
{
    static byte[] Jpeg(int size)
    {
        var data = new byte[size];
        new Random(7).NextBytes(data);
        data[0] = 0xff; data[1] = 0xd8; data[^2] = 0xff; data[^1] = 0xd9;
        return data;
    }

    [Fact]
    public void Quadro_e_dividido_e_remontado_igual()
    {
        var jpeg = Jpeg(70_000);
        var chunks = FrameProtocol.Split(41, jpeg, 1280, 720).ToList();
        Assert.Equal(5, chunks.Count);
        Assert.All(chunks, c => Assert.True(c.Length <= FrameProtocol.HeaderSize + FrameProtocol.DefaultChunkSize));
        var assembler = new FrameAssembler();
        FrameAssembler.Frame? done = null;
        foreach (var chunk in chunks.AsEnumerable().Reverse()) done = assembler.Add(chunk) ?? done; // fora de ordem
        Assert.NotNull(done);
        Assert.Equal(jpeg, done!.Value.Jpeg);
        Assert.Equal((41u, 1280, 720), (done.Value.FrameId, done.Value.Width, done.Value.Height));
    }

    [Fact]
    public void Vetor_fixo_do_cabecalho_e_o_mesmo_do_visualizador()
    {
        // Mesmo vetor conferido no teste do visualizador (TypeScript): se mudar, os dois lados quebram juntos.
        var chunk = FrameProtocol.Split(0x01020304, new byte[] { 0xff, 0xd8, 1, 2, 3, 4, 0xff, 0xd9 }.Concat(new byte[1100]).ToArray(), 1920, 1080).First();
        Assert.Equal("55570101" + "01020304" + "0000" + "0001" + "0780" + "0438", Convert.ToHexString(chunk.AsSpan(0, 16)).ToLowerInvariant());
    }

    [Fact]
    public void Quadro_antigo_incompleto_e_descartado_quando_chega_um_novo()
    {
        var assembler = new FrameAssembler();
        var old = FrameProtocol.Split(1, Jpeg(40_000), 800, 600).ToList();
        Assert.Null(assembler.Add(old[0]));
        var fresh = FrameProtocol.Split(2, Jpeg(20_000), 800, 600).ToList();
        FrameAssembler.Frame? done = null;
        foreach (var chunk in fresh) done = assembler.Add(chunk) ?? done;
        Assert.Equal(2u, done!.Value.FrameId);
        Assert.Null(assembler.Add(old[1])); // atrasado de quadro já substituído
    }

    [Theory]
    [InlineData(0)]
    [InlineData(10)]
    public void Mensagem_curta_ou_vazia_nao_quebra(int size) => Assert.False(FrameProtocol.TryParse(new byte[size], out _));

    [Fact]
    public void Cabecalho_invalido_e_recusado()
    {
        var chunk = FrameProtocol.Split(1, Jpeg(2000), 10, 10).First();
        chunk[2] = 9; // versão desconhecida
        Assert.False(FrameProtocol.TryParse(chunk, out _));
        chunk[2] = 1; chunk[8] = 0xff; // índice >= total
        Assert.False(FrameProtocol.TryParse(chunk, out _));
    }

    [Fact]
    public void Qualidade_nunca_passa_do_limite_da_empresa()
    {
        var limits = new LiveLimits(3, 800, 50, 1000);
        foreach (var profile in Enum.GetValues<LiveProfile>())
        {
            var t = new AdaptiveQuality(limits, profile).Current();
            Assert.InRange(t.Fps, 1, 3); Assert.True(t.Width <= 800); Assert.True(t.Quality <= 50);
        }
    }

    [Fact]
    public void Congestionamento_reduz_e_rede_boa_recupera_devagar()
    {
        var q = new AdaptiveQuality(LiveLimits.Default, LiveProfile.Full);
        var start = q.Current();
        for (var i = 0; i < 4; i++) q.Observe(900, 3000);
        Assert.True(q.Level >= 4);
        Assert.True(q.Current().Quality < start.Quality || q.Current().Width < start.Width);
        for (var i = 0; i < 11; i++) q.Observe(50, 100);
        var level = q.Level;
        q.Observe(50, 100);
        Assert.Equal(level - 1, q.Level);
        for (var i = 0; i < 200; i++) q.Observe(900, 9000);
        Assert.Equal(AdaptiveQuality.MaxLevel, q.Level);
        Assert.True(q.Current().Fps >= 1 && q.Current().Width >= 320);
    }

    [Fact]
    public void Miniatura_e_economica_e_ampliar_troca_o_perfil()
    {
        var q = new AdaptiveQuality(LiveLimits.Default, LiveProfile.Thumb);
        var thumb = q.Current();
        Assert.Equal(1, thumb.Fps); Assert.True(thumb.Width <= 360);
        q.SetProfile(LiveProfile.Full);
        Assert.True(q.Current().Width > thumb.Width);
    }

    [Theory]
    [InlineData("""{"t":"ack","id":7}""", "ack")]
    [InlineData("""{"t":"profile","p":"full"}""", "profile")]
    [InlineData("""{"t":"monitor","i":1}""", "monitor")]
    [InlineData("""{"t":"ping","ts":123}""", "ping")]
    [InlineData("""{"t":"bye"}""", "bye")]
    public void Mensagens_validas_do_visualizador(string json, string type) => Assert.Equal(type, ControlMessages.ParseViewer(json)?.Type);

    [Theory]
    [InlineData("não é json")]
    [InlineData("""{"t":"profile","p":"ultra"}""")]
    [InlineData("""{"t":"in","k":"run","x":1}""")]
    [InlineData("""{"t":"in","k":"kd"}""")]
    [InlineData("""{"t":"file","op":"offer","id":1,"name":"","size":1}""")]
    [InlineData("""{"t":"file","op":"delete","id":1}""")]
    [InlineData("""{"t":"clip","op":"watch"}""")]
    [InlineData("""{"t":"tune","q":"ultra"}""")]
    [InlineData("""{"t":"monitor","i":99}""")]
    [InlineData("""{"t":"exec","cmd":"calc"}""")]
    [InlineData("""{"t":"ack","id":"x"}""")]
    public void Mensagens_invalidas_sao_ignoradas_e_nunca_executam_comandos(string json) => Assert.Null(ControlMessages.ParseViewer(json));

    [Fact]
    public void Hello_e_stats_sao_json_com_o_formato_esperado()
    {
        var hello = JsonNode.Parse(ControlMessages.Hello(2, 0, "Sua tela está sendo exibida.", "jpeg"))!;
        Assert.Equal("hello", (string)hello["t"]!); Assert.Equal(2, (int)hello["monitors"]!);
        var stats = JsonNode.Parse(ControlMessages.Stats(12.4, 800.2, 5, 1280, "relay", 3.14))!;
        Assert.Equal("relay", (string)stats["path"]!);
    }
}
