using System.Runtime.InteropServices;
using UnionWorld.Agent.Core.Live;
using Vortice.MediaFoundation;

namespace UnionWorld.Agent.Windows;

[ComImport, Guid("901db4c7-31ce-41a2-85dc-8fa0bf41b8da"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICodecApi
{
    [PreserveSig] int IsSupported(ref Guid api);
    [PreserveSig] int IsModifiable(ref Guid api);
    [PreserveSig] int GetParameterRange(ref Guid api, IntPtr min, IntPtr max, IntPtr step);
    [PreserveSig] int GetParameterValues(ref Guid api, IntPtr values, IntPtr count);
    [PreserveSig] int GetDefaultValue(ref Guid api, IntPtr value);
    [PreserveSig] int GetValue(ref Guid api, IntPtr value);
    [PreserveSig] int SetValue(ref Guid api, [In, MarshalAs(UnmanagedType.Struct)] ref object value);
}

/// <summary>
/// H.264 (baseline, Annex B) pelo Media Foundation do Windows: o codificador do fabricante da GPU quando existe (Quick Sync, NVENC, AMF
/// expõem-se como MFTs de hardware) ou o codificador por software da Microsoft. Baixa latência, sem quadros B, entrada NV12.
/// </summary>
public sealed class H264Encoder : IVideoEncoder
{
    static readonly Guid AsyncUnlock = new("e5666d6b-3422-4eb6-a421-da7db1f8e207");
    static readonly Guid LowLatency = new("9c27891a-ed7a-40e1-88e8-b22727a024ee");
    static readonly Guid RateControlMode = new("1c0608e9-370c-4710-8a58-cb6181c42423");
    static readonly Guid MeanBitRate = new("f7222374-2144-4815-b550-a37f8e12ee52");
    static readonly Guid GopSize = new("95f31b26-95a4-41aa-9303-246a7fc6eef1");
    static readonly Guid ForceKeyFrame = new("398c1b98-8353-475a-9ef2-8f265d260345");
    static readonly Guid QualityVsSpeed = new("98332df8-03cd-476b-89fa-3f9e442dec9f");
    const int NeedMoreInput = unchecked((int)0xC00D6D72), StreamChange = unchecked((int)0xC00D6D61);

    static readonly Lazy<bool> Started = new(() => { MediaFactory.MFStartup(true).CheckError(); return true; });

    readonly IMFTransform transform;
    readonly IMFActivate activate;
    readonly IMFMediaEventGenerator? events; // só MFTs assíncronos (hardware)
    readonly ICodecApi? codec;
    readonly int width, height, fps;
    int kbps, needInput;
    long time;
    byte[] output = new byte[64 * 1024];
    byte[] header = Array.Empty<byte>();
    readonly IMFSample[] inputs = new IMFSample[3];
    readonly IMFMediaBuffer[] inputBuffers = new IMFMediaBuffer[3];
    int inputIndex;

    public string Codec => "h264";
    public string Name => Hardware ? "h264 hw" : "h264 sw";
    public bool Hardware { get; }
    public string Implementation { get; }

    public static bool HardwareAvailable()
    {
        var found = Enumerate(true);
        foreach (var item in found) item.Dispose();
        return found.Count > 0;
    }

    static List<IMFActivate> Enumerate(bool hardware)
    {
        _ = Started.Value;
        const uint sync = 0x1, hw = 0x4, sorted = 0x40;
        var flags = hardware ? hw | sorted : sync | sorted;
        var output = new RegisterTypeInfo { GuidMajorType = MediaTypeGuids.Video, GuidSubtype = VideoFormatGuids.H264 };
        // A coleção não é descartada aqui: descartá-la liberaria os próprios itens devolvidos. Quem chama libera cada um.
        var found = MediaFactory.MFTEnumEx(TransformCategoryGuids.VideoEncoder, flags, null, output);
        return found.ToList();
    }

    /// <summary>Cria o codificador: tenta cada MFT do tipo pedido até um aceitar a configuração.</summary>
    public static H264Encoder Create(int width, int height, int fps, int kbps, bool hardware)
    {
        Exception? last = null;
        var candidates = Enumerate(hardware);
        for (var i = 0; i < candidates.Count; i++)
        {
            try
            {
                var encoder = new H264Encoder(candidates[i], hardware, width, height, fps, kbps);
                for (var rest = i + 1; rest < candidates.Count; rest++) candidates[rest].Dispose();
                return encoder; // o escolhido pertence ao codificador, que o libera
            }
            catch (Exception e) when (e is not OutOfMemoryException) { last = e; candidates[i].Dispose(); }
        }
        throw new NotSupportedException((hardware ? "Sem codificador H.264 de hardware utilizável" : "Sem codificador H.264 por software") + (last is null ? "." : ": " + last.Message), last);
    }

    H264Encoder(IMFActivate activate, bool hardware, int width, int height, int fps, int kbps)
    {
        this.activate = activate; Hardware = hardware; this.width = width; this.height = height; this.fps = Math.Clamp(fps, 1, 60); this.kbps = Math.Clamp(kbps, 80, 50_000);
        if (width % 2 != 0 || height % 2 != 0) throw new ArgumentException("Dimensões ímpares.");
        string name; try { name = activate.FriendlyName; } catch (Exception) { name = "MFT"; }
        Implementation = name;
        transform = activate.ActivateObject<IMFTransform>();
        try
        {
            var attributes = transform.Attributes;
            if (hardware)
            {
                attributes.Set(AsyncUnlock, 1u);
                events = transform.QueryInterface<IMFMediaEventGenerator>();
            }
            try { attributes?.Set(LowLatency, 1u); } catch (Exception) { }
            codec = QueryCodecApi(transform.NativePointer);
            Set(RateControlMode, 0u);                 // taxa constante
            Set(MeanBitRate, (uint)this.kbps * 1000);
            Set(LowLatency, true);
            Set(GopSize, (uint)(this.fps * 10));      // quadros-chave a pedido; o intervalo longo é só a rede de segurança
            Set(QualityVsSpeed, 25u);

            using var outputType = MediaFactory.MFCreateMediaType();
            outputType.Set(MediaTypeAttributeKeys.MajorType, MediaTypeGuids.Video);
            outputType.Set(MediaTypeAttributeKeys.Subtype, VideoFormatGuids.H264);
            outputType.Set(MediaTypeAttributeKeys.AvgBitrate, (uint)this.kbps * 1000);
            outputType.Set(MediaTypeAttributeKeys.InterlaceMode, 2u);
            outputType.Set(MediaTypeAttributeKeys.Mpeg2Profile, 66u); // baseline
            MediaFactory.MFSetAttributeSize(outputType, MediaTypeAttributeKeys.FrameSize, (uint)width, (uint)height).CheckError();
            MediaFactory.MFSetAttributeRatio(outputType, MediaTypeAttributeKeys.FrameRate, (uint)this.fps, 1).CheckError();
            MediaFactory.MFSetAttributeRatio(outputType, MediaTypeAttributeKeys.PixelAspectRatio, 1, 1).CheckError();
            transform.SetOutputType(0, outputType, 0);

            using var inputType = MediaFactory.MFCreateMediaType();
            inputType.Set(MediaTypeAttributeKeys.MajorType, MediaTypeGuids.Video);
            inputType.Set(MediaTypeAttributeKeys.Subtype, VideoFormatGuids.NV12);
            inputType.Set(MediaTypeAttributeKeys.InterlaceMode, 2u);
            MediaFactory.MFSetAttributeSize(inputType, MediaTypeAttributeKeys.FrameSize, (uint)width, (uint)height).CheckError();
            MediaFactory.MFSetAttributeRatio(inputType, MediaTypeAttributeKeys.FrameRate, (uint)this.fps, 1).CheckError();
            MediaFactory.MFSetAttributeRatio(inputType, MediaTypeAttributeKeys.PixelAspectRatio, 1, 1).CheckError();
            transform.SetInputType(0, inputType, 0);

            transform.ProcessMessage(TMessageType.MessageNotifyBeginStreaming, UIntPtr.Zero);
            transform.ProcessMessage(TMessageType.MessageNotifyStartOfStream, UIntPtr.Zero);
            var size = width * height * 3 / 2;
            for (var i = 0; i < inputs.Length; i++)
            {
                inputBuffers[i] = MediaFactory.MFCreateMemoryBuffer(size);
                inputs[i] = MediaFactory.MFCreateSample();
                inputs[i].AddBuffer(inputBuffers[i]);
            }
        }
        catch { Dispose(); throw; }
    }

    static ICodecApi? QueryCodecApi(IntPtr unknown)
    {
        try
        {
            var iid = typeof(ICodecApi).GUID;
            if (Marshal.QueryInterface(unknown, ref iid, out var pointer) != 0) return null;
            try { return (ICodecApi)Marshal.GetObjectForIUnknown(pointer); } finally { Marshal.Release(pointer); }
        }
        catch (Exception) { return null; }
    }

    void Set(Guid property, object value)
    {
        if (codec is null) return;
        var key = property; var boxed = value;
        codec.SetValue(ref key, ref boxed); // propriedades não suportadas são ignoradas pelo codificador
    }

    public ReadOnlyMemory<byte> Encode(VideoFrame frame, int targetKbps, int targetFps, bool keyFrame)
    {
        if (frame.Width != width || frame.Height != height || frame.Layout != FrameLayout.Nv12) throw new ArgumentException("Quadro incompatível com o codificador.");
        targetKbps = Math.Clamp(targetKbps, 80, 50_000);
        if (Math.Abs(targetKbps - kbps) > kbps / 10) { kbps = targetKbps; Set(MeanBitRate, (uint)kbps * 1000); }
        if (keyFrame) Set(ForceKeyFrame, 1u);

        var sample = inputs[inputIndex]; var buffer = inputBuffers[inputIndex]; inputIndex = (inputIndex + 1) % inputs.Length;
        buffer.Lock(out var pointer, out _, out _);
        try { Marshal.Copy(frame.Data, 0, pointer, frame.Data.Length); } finally { buffer.Unlock(); }
        buffer.CurrentLength = frame.Data.Length;
        var duration = 10_000_000L / Math.Clamp(targetFps, 1, 60);
        sample.SampleTime = time; sample.SampleDuration = duration; time += duration;

        var length = 0;
        if (events is null)
        {
            transform.ProcessInput(0, sample, 0);
            while (Drain(ref length)) { }
        }
        else
        {
            // Assíncrono: espera o pedido de entrada, entrega e recolhe a saída que já estiver pronta.
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var delivered = false; var got = false;
            while (clock.ElapsedMilliseconds < 500 && !(delivered && got))
            {
                if (!delivered && needInput > 0) { transform.ProcessInput(0, sample, 0); needInput--; delivered = true; continue; }
                var kind = NextEvent();
                if (kind == MediaEventTypes.TransformNeedInput) needInput++;
                else if (kind == MediaEventTypes.TransformHaveOutput) got |= Drain(ref length);
                else Thread.Sleep(1);
            }
            if (!delivered) throw new InvalidOperationException("O codificador de hardware parou de aceitar quadros.");
        }
        return new ReadOnlyMemory<byte>(output, 0, length);
    }

    MediaEventTypes? NextEvent()
    {
        try { using var e = events!.GetEvent(1 /* MF_EVENT_FLAG_NO_WAIT */); return e.EventType; }
        catch (SharpGen.Runtime.SharpGenException x) when (x.HResult == unchecked((int)0xC00D3E80)) { return null; } // nenhum evento ainda
    }

    /// <summary>Recolhe uma saída. Falso quando o codificador não tem mais nada pronto.</summary>
    bool Drain(ref int length)
    {
        var info = transform.GetOutputStreamInfo(0);
        var provides = ((int)info.Flags & (0x100 | 0x200)) != 0;
        var data = new OutputDataBuffer { StreamID = 0 };
        IMFSample? own = null;
        try
        {
            if (!provides)
            {
                own = MediaFactory.MFCreateSample();
                using var target = MediaFactory.MFCreateMemoryBuffer(Math.Max((int)info.Size, width * height * 3 / 2));
                own.AddBuffer(target);
                data.Sample = own;
            }
            var result = transform.ProcessOutput(ProcessOutputFlags.None, 1, ref data, out _);
            if (result.Code == NeedMoreInput) return false;
            if (result.Code == StreamChange)
            {
                using var type = transform.GetOutputAvailableType(0, 0);
                transform.SetOutputType(0, type, 0);
                return true;
            }
            result.CheckError();
            var produced = data.Sample;
            if (produced is null) return false;
            try
            {
                using var contiguous = produced.ConvertToContiguousBuffer();
                contiguous.Lock(out var pointer, out _, out var count);
                try { Append(pointer, count, ref length); } finally { contiguous.Unlock(); }
            }
            finally { if (own is null) produced.Dispose(); }
            return true;
        }
        finally
        {
            data.Events?.Dispose();
            own?.Dispose();
        }
    }

    void Append(IntPtr pointer, int count, ref int length)
    {
        if (count <= 0) return;
        var chunk = new byte[count]; Marshal.Copy(pointer, chunk, 0, count);
        var (hasSps, hasIdr) = Scan(chunk);
        if (hasSps) header = ExtractHeader(chunk);
        // Todo quadro-chave precisa levar SPS/PPS para o navegador poder começar (ou recomeçar) a decodificar.
        var prefix = hasIdr && !hasSps ? (header.Length > 0 ? header : SequenceHeader()) : Array.Empty<byte>();
        var total = length + prefix.Length + count;
        if (total > output.Length) Array.Resize(ref output, Math.Max(output.Length * 2, total));
        prefix.CopyTo(output, length); chunk.CopyTo(output, length + prefix.Length);
        length = total;
    }

    byte[] SequenceHeader()
    {
        try { using var type = transform.GetOutputCurrentType(0); return header = type.GetBlob(MediaTypeAttributeKeys.MpegSequenceHeader) ?? Array.Empty<byte>(); }
        catch (Exception) { return Array.Empty<byte>(); }
    }

    static IEnumerable<(int Start, int Type)> Units(byte[] data)
    {
        for (var i = 0; i + 3 < data.Length; i++)
        {
            if (data[i] != 0 || data[i + 1] != 0) continue;
            var length = data[i + 2] == 1 ? 3 : data[i + 2] == 0 && data[i + 3] == 1 ? 4 : 0;
            if (length == 0 || i + length >= data.Length) continue;
            yield return (i, data[i + length] & 0x1f);
            i += length;
        }
    }

    internal static (bool Sps, bool Idr) Scan(byte[] data)
    {
        bool sps = false, idr = false;
        foreach (var (_, type) in Units(data)) { if (type == 7) sps = true; if (type == 5) idr = true; }
        return (sps, idr);
    }

    static byte[] ExtractHeader(byte[] data)
    {
        var units = Units(data).ToList();
        using var result = new MemoryStream();
        for (var i = 0; i < units.Count; i++)
        {
            if (units[i].Type is not (7 or 8)) continue;
            var end = i + 1 < units.Count ? units[i + 1].Start : data.Length;
            result.Write(data, units[i].Start, end - units[i].Start);
        }
        return result.ToArray();
    }

    public void Dispose()
    {
        try { transform.ProcessMessage(TMessageType.MessageNotifyEndOfStream, UIntPtr.Zero); transform.ProcessMessage(TMessageType.MessageCommandFlush, UIntPtr.Zero); } catch (Exception) { }
        foreach (var s in inputs) s?.Dispose();
        foreach (var b in inputBuffers) b?.Dispose();
        if (codec is not null) { try { Marshal.ReleaseComObject(codec); } catch (Exception) { } }
        events?.Dispose();
        try { transform.Dispose(); } catch (Exception) { }
        try { activate.ShutdownObject(); } catch (Exception) { }
        try { activate.Dispose(); } catch (Exception) { }
    }
}
