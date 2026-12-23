using System.Buffers.Binary;

namespace UnionWorld.Agent.Core.Live;

/// <summary>
/// Quadros de tela pelo canal de dados do WebRTC. Cada quadro JPEG é dividido em blocos pequenos (o SCTP limita o
/// tamanho de cada mensagem) com um cabeçalho fixo de 16 bytes, em ordem de rede:
/// "UW" (2) | versão=1 (1) | tipo=1 JPEG (1) | idDoQuadro u32 | índiceDoBloco u16 | totalDeBlocos u16 | largura u16 | altura u16.
/// O visualizador do CRM (TypeScript) implementa exatamente o mesmo formato; os dois lados são testados contra os mesmos vetores.
/// </summary>
public static class FrameProtocol
{
    public const int HeaderSize = 16;
    public const int DefaultChunkSize = 15000;
    public const byte Version = 1;
    public const byte KindJpeg = 1;
    public const int MaxChunks = 200;

    public static IEnumerable<byte[]> Split(uint frameId, ReadOnlyMemory<byte> jpeg, int width, int height, int chunkSize = DefaultChunkSize)
    {
        if (jpeg.Length == 0) throw new ArgumentException("Quadro vazio.", nameof(jpeg));
        if (chunkSize < 1024) throw new ArgumentOutOfRangeException(nameof(chunkSize));
        var count = (jpeg.Length + chunkSize - 1) / chunkSize;
        if (count > MaxChunks) throw new ArgumentException("Quadro grande demais.", nameof(jpeg));
        for (var i = 0; i < count; i++)
        {
            var part = jpeg.Slice(i * chunkSize, Math.Min(chunkSize, jpeg.Length - i * chunkSize));
            var buffer = new byte[HeaderSize + part.Length];
            buffer[0] = 0x55; buffer[1] = 0x57; buffer[2] = Version; buffer[3] = KindJpeg;
            BinaryPrimitives.WriteUInt32BigEndian(buffer.AsSpan(4), frameId);
            BinaryPrimitives.WriteUInt16BigEndian(buffer.AsSpan(8), (ushort)i);
            BinaryPrimitives.WriteUInt16BigEndian(buffer.AsSpan(10), (ushort)count);
            BinaryPrimitives.WriteUInt16BigEndian(buffer.AsSpan(12), (ushort)Math.Clamp(width, 0, ushort.MaxValue));
            BinaryPrimitives.WriteUInt16BigEndian(buffer.AsSpan(14), (ushort)Math.Clamp(height, 0, ushort.MaxValue));
            part.Span.CopyTo(buffer.AsSpan(HeaderSize));
            yield return buffer;
        }
    }

    public readonly record struct Chunk(uint FrameId, int Index, int Count, int Width, int Height, ReadOnlyMemory<byte> Payload);

    public static bool TryParse(ReadOnlyMemory<byte> message, out Chunk chunk)
    {
        chunk = default;
        var span = message.Span;
        if (span.Length <= HeaderSize || span[0] != 0x55 || span[1] != 0x57 || span[2] != Version || span[3] != KindJpeg) return false;
        var index = BinaryPrimitives.ReadUInt16BigEndian(span[8..]);
        var count = BinaryPrimitives.ReadUInt16BigEndian(span[10..]);
        if (count == 0 || count > MaxChunks || index >= count) return false;
        chunk = new Chunk(BinaryPrimitives.ReadUInt32BigEndian(span[4..]), index, count,
            BinaryPrimitives.ReadUInt16BigEndian(span[12..]), BinaryPrimitives.ReadUInt16BigEndian(span[14..]), message[HeaderSize..]);
        return true;
    }
}

/// <summary>Remonta quadros a partir dos blocos. Mantém no máximo um quadro incompleto; quadros antigos são descartados.</summary>
public sealed class FrameAssembler
{
    uint currentId;
    int expected;
    int received;
    int width, height;
    byte[]?[]? parts;
    public const int MaxFrameBytes = 3_000_000;

    public readonly record struct Frame(uint FrameId, int Width, int Height, byte[] Jpeg);

    public Frame? Add(ReadOnlyMemory<byte> message)
    {
        if (!FrameProtocol.TryParse(message, out var chunk)) return null;
        if (parts is null || chunk.FrameId != currentId)
        {
            // Um quadro novo substitui um incompleto (rede perdeu blocos): nunca acumula quadros pela metade.
            if (parts is not null && unchecked(chunk.FrameId - currentId) > int.MaxValue) return null; // quadro antigo atrasado
            currentId = chunk.FrameId; expected = chunk.Count; received = 0; width = chunk.Width; height = chunk.Height;
            parts = new byte[]?[expected];
        }
        if (chunk.Count != expected || parts[chunk.Index] is not null) return null;
        parts[chunk.Index] = chunk.Payload.ToArray();
        received++;
        if (received < expected) return null;
        var total = parts.Sum(p => p!.Length);
        if (total > MaxFrameBytes) { parts = null; return null; }
        var jpeg = new byte[total];
        var offset = 0;
        foreach (var p in parts) { p!.CopyTo(jpeg, offset); offset += p!.Length; }
        parts = null;
        return new Frame(currentId, width, height, jpeg);
    }
}
