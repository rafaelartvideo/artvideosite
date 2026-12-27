using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using UnionWorld.PrintAgent;

var data=Enumerable.Range(0,20000).Select(i=>(byte)(i%251)).ToArray();
var hash=Convert.ToHexString(SHA256.HashData(data));
foreach(bool ignoreRange in new[]{false,true}){
    string path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".exe");
    var offsets=new List<long>();
    int calls=0;
    await UpdateDownload.TransferAsync(()=>new HttpClient(new FakeHandler(request=>{
        long offset=request.Headers.Range?.Ranges.First().From??0;offsets.Add(offset);calls++;
        if(calls==1)return new HttpResponseMessage(HttpStatusCode.OK){Content=new StreamContent(new BrokenStream(data,7000))};
        if(offset!=7000)throw new Exception("Expected retained partial download, got "+offset);
        var response=new HttpResponseMessage(ignoreRange?HttpStatusCode.OK:HttpStatusCode.PartialContent){Content=new ByteArrayContent(ignoreRange?data:data[(int)offset..])};
        if(!ignoreRange)response.Content.Headers.ContentRange=new ContentRangeHeaderValue(offset,data.Length-1,data.Length);
        return response;
    })),"https://example.invalid/download",path,data.Length,hash,null);
    if(!File.ReadAllBytes(path).SequenceEqual(data)||calls!=2)throw new Exception("Resume verification failed.");
    File.Delete(path);
}
var invalid=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".exe");
try{
    await UpdateDownload.TransferAsync(()=>new HttpClient(new FakeHandler(_=>new HttpResponseMessage(HttpStatusCode.OK){Content=new ByteArrayContent(data)})),"https://example.invalid/download",invalid,data.Length,new string('0',64),null);
    throw new Exception("Wrong hash accepted.");
}catch(InvalidDataException){if(File.Exists(invalid))throw new Exception("Invalid file left on disk.");}
Console.WriteLine("Interrupted download, range fallback and integrity checks passed.");

sealed class FakeHandler(Func<HttpRequestMessage,HttpResponseMessage> respond):HttpMessageHandler{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)=>Task.FromResult(respond(request));
}
sealed class BrokenStream(byte[] bytes,int limit):MemoryStream(bytes){
    public override ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken ct=default){
        if(Position>=limit)throw new IOException("Simulated TLS interruption");
        return base.ReadAsync(buffer[..Math.Min(buffer.Length,limit-(int)Position)],ct);
    }
}
