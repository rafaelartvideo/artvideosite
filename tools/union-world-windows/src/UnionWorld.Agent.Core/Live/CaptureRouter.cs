namespace UnionWorld.Agent.Core.Live;

public enum CaptureUpdate { Frame, NoImage, Lost }

/// <summary>Uma fonte de imagem de um monitor, produzida por um mecanismo.</summary>
public interface ICaptureSource : IDisposable
{
    string Backend { get; }
    /// <summary>Busca a imagem mais nova. <paramref name="firstFrameWait"/> só vale enquanto ainda não há imagem nenhuma.</summary>
    CaptureUpdate Update(TimeSpan firstFrameWait);
}

/// <summary>
/// O que foi pedido e o que de fato está produzindo a imagem de um monitor. <paramref name="Reason"/> só existe quando os dois diferem
/// por causa de uma reserva.
/// </summary>
public sealed record CaptureState(string Requested, string? Effective, string? Reason, bool? Border);

/// <summary>Motivo legível de uma falha de captura, sempre com o código do Windows para o suporte.</summary>
public static class CaptureFailures
{
    public static string Describe(Exception error)
    {
        var code = unchecked((uint)error.HResult);
        var text = code switch
        {
            0x887A0004 => "o Windows não permite duplicar este monitor com a placa de vídeo em uso (comum com duas placas ou monitor virtual)",
            0x80070005 => "acesso negado pelo Windows (tela segura, UAC ou permissão)",
            0x887A0022 => "limite de programas capturando a tela ao mesmo tempo",
            0x887A0026 => "o Windows retirou o acesso à tela (resolução, tela cheia ou troca de usuário)",
            0x887A0028 => "sessão remota ou desconectada",
            0x887A0005 or 0x887A0007 => "o driver de vídeo foi reiniciado",
            0x80070057 => "o Windows recusou o pedido (monitor já capturado ou driver sem suporte)",
            _ => error is NotSupportedException ? error.Message.TrimEnd('.') : "falha " + error.GetType().Name,
        };
        return error is NotSupportedException && code == 0x80131515 ? text : $"{text} [0x{code:X8}]";
    }
}

/// <summary>
/// Mantém a fonte de um monitor conforme a ordem permitida (um só mecanismo quando a escolha é manual; reservas apenas no automático).
/// A fonte de reserva que está funcionando nunca é fechada só para testar o mecanismo preferido: o preferido é aberto ao lado e assume quando entrega a primeira imagem. Um preferido que abriu mas ainda não
/// entregou nada (o DXGI só entrega quando a tela muda) não é uma falha e continua aberto.
/// </summary>
public sealed class CaptureRouter<T> : IDisposable where T : class, ICaptureSource
{
    readonly Func<DateTimeOffset> now;
    readonly CaptureHealth health;
    readonly string key;
    T? active, waiting;
    DateTimeOffset retryAt;
    string? preferredReason;

    /// <summary>Espera pela primeira imagem do preferido antes de recorrer à reserva.</summary>
    public TimeSpan PreferredWait { get; init; } = TimeSpan.FromMilliseconds(400);
    public TimeSpan FallbackWait { get; init; } = TimeSpan.FromMilliseconds(1500);
    /// <summary>Com um único mecanismo permitido não há o que usar no lugar: ele é tentado de novo logo, sem o descanso longo.</summary>
    public TimeSpan OnlyRetry { get; init; } = TimeSpan.FromSeconds(3);
    /// <summary>O mecanismo abriu e ainda não entregou a primeira imagem: é espera, não falha.</summary>
    public bool AwaitingFirstImage => waiting is not null;
    bool only;

    public CaptureRouter(CaptureHealth health, string key, Func<DateTimeOffset>? now = null)
    {
        this.health = health; this.key = key; this.now = now ?? (() => DateTimeOffset.UtcNow);
    }

    public T? Active => active;
    public int OpenSources(Func<T, bool> counts) => (active is not null && counts(active) ? 1 : 0) + (waiting is not null && counts(waiting) ? 1 : 0);

    /// <summary>Por que a imagem não vem do mecanismo preferido; null quando vem.</summary>
    public string? Reason { get; private set; }

    /// <summary>A preferência mudou: tenta o novo preferido já, sem interromper a imagem atual.</summary>
    public void Retry() { retryAt = default; preferredReason = null; Close(ref waiting); }

    public T? Resolve(IReadOnlyList<string> order, Func<string, T> create, Func<T, bool> stale)
    {
        if (order.Count == 0) return null;
        var wanted = order[0];
        only = order.Count == 1;
        if (active is not null && (stale(active) || !order.Contains(active.Backend))) Close(ref active);
        if (waiting is not null && (stale(waiting) || waiting.Backend != wanted)) Close(ref waiting);

        // Acesso perdido (resolução, tela cheia, suspensão): a fonte é fechada e recriada logo abaixo.
        if (active?.Backend == wanted && ActiveDelivers()) return Delivered(wanted);

        TryPreferred(wanted, create);
        if (active?.Backend == wanted) return Delivered(wanted);

        // Reserva já aberta e funcionando: continua nela.
        if (active is not null && ActiveDelivers()) return Fallback(wanted);

        foreach (var backend in order.Skip(1))
        {
            var id = key + ":" + backend;
            // O GDI é a última porta: não descansa.
            if (backend != CaptureMechanisms.Gdi && !health.Usable(id)) continue;
            try
            {
                for (var attempt = 0; attempt < 2; attempt++)
                {
                    active = create(backend);
                    var update = active.Update(FallbackWait);
                    if (update == CaptureUpdate.Frame) { health.Succeeded(id); return Fallback(wanted); }
                    Close(ref active);
                    if (update == CaptureUpdate.NoImage) break;
                }
            }
            catch (Exception e) when (e is not OutOfMemoryException) { Close(ref active); health.Failed(id); }
        }
        Reason = preferredReason ?? "nenhum mecanismo entregou imagem";
        return null;
    }

    /// <summary>Atualiza a fonte em uso. Quando ela não entrega (ou lança, como num driver reiniciado) é fechada, sem derrubar a transmissão.</summary>
    bool ActiveDelivers()
    {
        try
        {
            if (active!.Update(FallbackWait) == CaptureUpdate.Frame) return true;
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            var id = key + ":" + active!.Backend;
            if (active.Backend != CaptureMechanisms.Gdi) health.Failed(id);
            preferredReason ??= active.Backend + " parou: " + CaptureFailures.Describe(e);
        }
        Close(ref active);
        return false;
    }

    void TryPreferred(string wanted, Func<string, T> create)
    {
        var id = key + ":" + wanted;
        if (waiting is null && (now() < retryAt || (!only && wanted != CaptureMechanisms.Gdi && !health.Usable(id)))) return;
        try
        {
            for (var attempt = 0; attempt < 2; attempt++)
            {
                var opening = waiting is null;
                waiting ??= create(wanted);
                // Ao abrir, espera um instante pela primeira imagem; depois, com uma reserva no ar, só consulta: a transmissão não para.
                var update = waiting.Update(opening || active is null ? PreferredWait : TimeSpan.Zero);
                if (update == CaptureUpdate.Frame)
                {
                    Close(ref active);
                    active = waiting; waiting = null;
                    return;
                }
                if (update == CaptureUpdate.NoImage) { preferredReason = Waiting(wanted); return; }
                Close(ref waiting);
            }
            Failed(id, wanted + " perdeu o acesso à tela ao iniciar");
        }
        catch (Exception e) when (e is not OutOfMemoryException) { Close(ref waiting); Failed(id, CaptureFailures.Describe(e)); }
    }

    static string Waiting(string backend) => backend == CaptureMechanisms.Dxgi
        ? "DXGI aberto, aguardando a primeira mudança na tela"
        : backend + " aberto, aguardando a primeira imagem";

    void Failed(string id, string why)
    {
        preferredReason = why;
        retryAt = now() + (only ? OnlyRetry : health.Spacing);
        health.Failed(id);
    }

    T Delivered(string wanted)
    {
        health.Succeeded(key + ":" + wanted);
        preferredReason = Reason = null; retryAt = default;
        Close(ref waiting);
        return active!;
    }

    T Fallback(string wanted)
    {
        Reason = preferredReason ?? wanted + " falhou e aguarda nova tentativa";
        return active!;
    }

    static void Close(ref T? source)
    {
        try { source?.Dispose(); } catch (Exception) { }
        source = null;
    }

    public void Dispose() { Close(ref active); Close(ref waiting); }
}
