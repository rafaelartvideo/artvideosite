using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace UnionWorld.PrintAgent;

internal sealed record DownloadProgress(int Percent,string Status);

internal static class UpdateDownload
{
    internal static async Task TransferAsync(Func<HttpClient> makeClient,string url,string output,long size,string sha256,IProgress<DownloadProgress>? progress,CancellationToken cancellation=default)
    {
        if(size<=0||size>300L*1024*1024)throw new InvalidDataException("Tamanho inválido.");
        try{
            for(int attempt=1;attempt<=3;attempt++){
                cancellation.ThrowIfCancellationRequested();
                long offset=File.Exists(output)?new FileInfo(output).Length:0;
                try{
                    if(offset<size){
                        using var client=makeClient();
                        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(cancellation);
                        timeout.CancelAfter(TimeSpan.FromMinutes(12));
                        var ct=timeout.Token;
                        using var request=new HttpRequestMessage(HttpMethod.Get,url);
                        request.Headers.AcceptEncoding.ParseAdd("identity");
                        if(offset>0)request.Headers.Range=new RangeHeaderValue(offset,null);
                        progress?.Report(new((int)(offset*100/size),attempt>1?"Retomando download · tentativa "+attempt+" de 3":"Baixando atualização"));
                        using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,ct);
                        response.EnsureSuccessStatusCode();
                        if(response.Content.Headers.ContentEncoding.Any(x=>!x.Equals("identity",StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("Codificação inesperada no download.");
                        if(response.StatusCode==HttpStatusCode.PartialContent){
                            var range=response.Content.Headers.ContentRange;
                            if(offset==0||range?.Unit!="bytes"||range.From!=offset||range.To!=size-1||range.Length!=size)throw new InvalidDataException("A resposta parcial não corresponde ao arquivo publicado.");
                        }else if(response.StatusCode==HttpStatusCode.OK){
                            offset=0; // The CDN may ignore Range; never append a full response.
                        }else throw new InvalidDataException("Resposta inesperada do servidor.");
                        if(response.Content.Headers.ContentLength is long length&&length!=size-offset)throw new InvalidDataException("O tamanho recebido diverge do release.");
                        await using var stream=await response.Content.ReadAsStreamAsync(ct);
                        await using var destination=new FileStream(output,offset==0?FileMode.Create:FileMode.Open,FileAccess.Write,FileShare.None,128*1024,true);
                        if(destination.Length!=offset)throw new InvalidDataException("O arquivo parcial foi alterado.");
                        destination.Position=offset;
                        var buffer=new byte[128*1024];int count,lastPercent=-1;
                        while((count=await stream.ReadAsync(buffer.AsMemory(),ct))>0){
                            if(offset+count>size)throw new InvalidDataException("O download excede o tamanho autorizado.");
                            await destination.WriteAsync(buffer.AsMemory(0,count),ct);
                            offset+=count;int percent=(int)(offset*100/size);
                            if(percent!=lastPercent){lastPercent=percent;progress?.Report(new(percent,"Baixando atualização"));}
                        }
                        if(offset!=size)throw new IOException("Download interrompido antes do final.");
                    }
                    progress?.Report(new(100,"Verificando integridade SHA-256"));
                    await using var file=File.OpenRead(output);
                    if(file.Length!=size||!string.Equals(Convert.ToHexString(await SHA256.HashDataAsync(file,cancellation)),sha256,StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("O arquivo não corresponde ao SHA-256 publicado. Nenhuma atualização foi instalada.");
                    return;
                }catch(Exception e) when(attempt<3&&!cancellation.IsCancellationRequested&&IsTransient(e)){
                    long saved=File.Exists(output)?new FileInfo(output).Length:0;
                    progress?.Report(new((int)Math.Min(100,saved*100/size),"Conexão interrompida. Tentando novamente..."));
                    await Task.Delay(TimeSpan.FromSeconds(attempt*2),cancellation);
                }
            }
        }catch{
            try{File.Delete(output);}catch{}
            throw;
        }
    }
    private static bool IsTransient(Exception e)=>e is not InvalidDataException && (e is IOException or OperationCanceledException || e is HttpRequestException h && (h.StatusCode==null||h.StatusCode==HttpStatusCode.RequestTimeout||h.StatusCode==HttpStatusCode.TooManyRequests||(int)h.StatusCode>=500));
}
