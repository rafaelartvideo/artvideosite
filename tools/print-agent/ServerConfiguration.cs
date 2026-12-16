using System.Drawing.Printing;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Forms;

namespace UnionWorld.PrintAgent;

static class ServerConfigStore
{
    static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web){WriteIndented=true,PropertyNameCaseInsensitive=true};
    public static string DirectoryPath=>Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"UnionWorld","PrintAgent");
    public static string SecurePath=>Path.Combine(DirectoryPath,"server.dpapi");
    public static string LegacyPath=>Path.Combine(DirectoryPath,"server.json");
    public static RemoteConfig? Read()
    {
        if(File.Exists(SecurePath)){
            var bytes=File.ReadAllBytes(SecurePath);
            if(bytes.Length>262144)throw new InvalidDataException("Configuração muito grande.");
            var clear=Protect(bytes,false);
            try{return JsonSerializer.Deserialize<RemoteConfig>(clear,Json);}
            finally{CryptographicOperations.ZeroMemory(clear);}
        }
        if(File.Exists(LegacyPath))return ReadImport(LegacyPath);
        return null;
    }
    public static RemoteConfig ReadImport(string path)
    {
        if(new FileInfo(path).Length>131072)throw new InvalidDataException("Arquivo muito grande.");
        return JsonSerializer.Deserialize<RemoteConfig>(File.ReadAllText(path),Json)??throw new InvalidDataException("Arquivo inválido.");
    }
    public static void Save(RemoteConfig value)
    {
        Directory.CreateDirectory(DirectoryPath);
        var clear=JsonSerializer.SerializeToUtf8Bytes(value,Json);
        try{
            var encrypted=Protect(clear,true);
            var temp=SecurePath+"."+Guid.NewGuid().ToString("N")+".tmp";
            try{File.WriteAllBytes(temp,encrypted);File.Move(temp,SecurePath,true);}
            finally{if(File.Exists(temp))File.Delete(temp);}
        }finally{CryptographicOperations.ZeroMemory(clear);}
    }
    [StructLayout(LayoutKind.Sequential)] struct Blob {public int Size; public IntPtr Data;}
    [DllImport("crypt32.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool CryptProtectData(ref Blob input,string description,IntPtr entropy,IntPtr reserved,IntPtr prompt,int flags,out Blob output);
    [DllImport("crypt32.dll",SetLastError=true)]
    static extern bool CryptUnprotectData(ref Blob input,IntPtr description,IntPtr entropy,IntPtr reserved,IntPtr prompt,int flags,out Blob output);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
    static byte[] Protect(byte[] bytes,bool encrypt)
    {
        var input=new Blob{Size=bytes.Length,Data=Marshal.AllocHGlobal(bytes.Length)};
        var output=new Blob();
        try{
            Marshal.Copy(bytes,0,input.Data,bytes.Length);
            // CRYPTPROTECT_UI_FORBIDDEN. No LOCAL_MACHINE flag: only this Windows user.
            bool ok=encrypt?CryptProtectData(ref input,"Union Print Agent",IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,1,out output):CryptUnprotectData(ref input,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,1,out output);
            if(!ok)throw new CryptographicException(Marshal.GetLastWin32Error());
            var result=new byte[output.Size];Marshal.Copy(output.Data,result,0,output.Size);return result;
        }finally{
            if(input.Data!=IntPtr.Zero){for(int i=0;i<input.Size;i++)Marshal.WriteByte(input.Data,i,0);Marshal.FreeHGlobal(input.Data);}
            if(output.Data!=IntPtr.Zero){for(int i=0;i<output.Size;i++)Marshal.WriteByte(output.Data,i,0);LocalFree(output.Data);}
        }
    }
}

sealed class ServerConfigurationForm:Form
{
    readonly TextBox pairingCode=new(){Dock=DockStyle.Fill,UseSystemPasswordChar=true,MaxLength=64};
    readonly Button save=new(){Text="Salvar configuração",AutoSize=true};
    bool saving;
    static readonly HttpClient PairHttp=new(new HttpClientHandler{AllowAutoRedirect=false}){Timeout=TimeSpan.FromSeconds(35)};
    readonly CheckedListBox allowed=new(){Dock=DockStyle.Fill,CheckOnClick=true};
    readonly CheckBox crmEnabled=new(){Text="Ativar servidor do CRM",AutoSize=true,Checked=true};
    readonly CheckBox filaEnabled=new(){Text="Ativar integração da Fila (opcional)",AutoSize=true};
    readonly NumericUpDown start=new(){Minimum=0,Maximum=23,Value=7,Dock=DockStyle.Fill};
    readonly NumericUpDown end=new(){Minimum=0,Maximum=23,Value=20,Dock=DockStyle.Fill};
    readonly Label description=new(){Dock=DockStyle.Fill,AutoSize=true,Text="Gere um código de pareamento na Central de impressão do CRM."};
    SourceConfig? crm,fila;
    public ServerConfigurationForm()
    {
        Text="Union Print Agent · Configurar servidor";Width=640;Height=545;StartPosition=FormStartPosition.CenterParent;
        var grid=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,RowCount=9,Padding=new Padding(16),AutoScroll=true};
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,155));grid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
        for(int i=0;i<9;i++)grid.RowStyles.Add(new RowStyle(i==5?SizeType.Percent:SizeType.AutoSize,i==5?100:0));
        var import=new Button{Text="Importar configuração (legado)",AutoSize=true};
        import.Click+=(_,_)=>Import();
        grid.Controls.Add(import,0,0);grid.Controls.Add(description,1,0);
        grid.Controls.Add(new Label{Text="Código de pareamento",AutoSize=true},0,1);grid.Controls.Add(pairingCode,1,1);
        grid.Controls.Add(new Label{Text="CRM",AutoSize=true},0,2);grid.Controls.Add(new Label{Text="Sem e-mail ou senha manual. Código de uso único.",AutoSize=true},1,2);
        grid.Controls.Add(new Label{Text="Início (hora)",AutoSize=true},0,3);grid.Controls.Add(start,1,3);
        grid.Controls.Add(new Label{Text="Fim (hora)",AutoSize=true},0,4);grid.Controls.Add(end,1,4);
        grid.Controls.Add(new Label{Text="Impressoras\ncompartilhadas",AutoSize=true},0,5);grid.Controls.Add(allowed,1,5);
        var flags=new FlowLayoutPanel{Dock=DockStyle.Fill,AutoSize=true,FlowDirection=FlowDirection.TopDown};flags.Controls.Add(crmEnabled);flags.Controls.Add(filaEnabled);grid.Controls.Add(flags,1,6);
        grid.Controls.Add(new Label{Text="Mesmo horário = 24h. A Fila pode permanecer desativada.",AutoSize=true,Dock=DockStyle.Fill},1,7);
        var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill,AutoSize=true,FlowDirection=FlowDirection.RightToLeft};
        save.Click+=async(_,_)=>await Save();
        var cancel=new Button{Text="Cancelar",AutoSize=true,DialogResult=DialogResult.Cancel};buttons.Controls.Add(save);buttons.Controls.Add(cancel);grid.Controls.Add(buttons,1,8);
        Controls.Add(grid);CancelButton=cancel;
        FormClosing+=(_,e)=>{if(saving)e.Cancel=true;};
        foreach(string printer in PrinterSettings.InstalledPrinters)allowed.Items.Add(printer);
        filaEnabled.Enabled=false;
        try{var previous=ServerConfigStore.Read();if(previous!=null)LoadSources(previous);}catch{description.Text="Configuração anterior indisponível. Importe uma nova.";}
    }
    void LoadSources(RemoteConfig value)
    {
        if(value.Sources is null||value.Sources.Length<1||value.Sources.Length>2||value.Sources.Any(s=>s.Kind!="crm"&&s.Kind!="fila")||value.Sources.Select(s=>s.Kind).Distinct().Count()!=value.Sources.Length)throw new InvalidDataException();
        var incoming=value.Sources.FirstOrDefault(s=>s.Kind=="crm");
        if(incoming!=null){
            crm=incoming;crmEnabled.Checked=crm.Enabled;
            start.Value=Math.Clamp(crm.OperatingStartHour??7,0,23);end.Value=Math.Clamp(crm.OperatingEndHour??20,0,23);
            for(int i=0;i<allowed.Items.Count;i++)allowed.SetItemChecked(i,(crm.AllowedPrinters??Array.Empty<string>()).Contains(allowed.Items[i].ToString()));
            description.Text=string.IsNullOrWhiteSpace(crm.Email)?"CRM: gere um novo código de pareamento.":"CRM: configuração existente. Deixe o código vazio para mantê-la.";
        }
        var existingFila=value.Sources.FirstOrDefault(s=>s.Kind=="fila");
        if(existingFila!=null)fila=existingFila;
        filaEnabled.Enabled=fila!=null;filaEnabled.Checked=fila?.Enabled==true;
    }
    void Import()
    {
        using var dialog=new OpenFileDialog{Filter="Configuração JSON (*.json)|*.json",CheckFileExists=true};
        if(dialog.ShowDialog(this)!=DialogResult.OK)return;
        try{LoadSources(ServerConfigStore.ReadImport(dialog.FileName));}
        catch{MessageBox.Show(this,"Arquivo de configuração inválido.","Union Print Agent",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
    }
    async Task Save()
    {
        if(saving)return;
        saving=true;save.Enabled=false;
        try{
            var sources=new List<SourceConfig>();
            var code=pairingCode.Text.Trim().ToLowerInvariant();
            var selected=allowed.CheckedItems.Cast<string>().ToArray();
            if(crmEnabled.Checked&&selected.Length==0)throw new InvalidOperationException("Selecione ao menos uma impressora compartilhada.");
            if(crmEnabled.Checked&&code.Length>0){
                if(code.Length!=64||!code.All(c=>Uri.IsHexDigit(c)))throw new InvalidOperationException("Código de pareamento inválido.");
                using var response=await PairHttp.PostAsJsonAsync("https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-print-pairing",new{code});
                if(!response.IsSuccessStatusCode)throw new InvalidOperationException((int)response.StatusCode switch {
                    400=>"Código de pareamento inválido.",
                    403=>"Código expirado, inválido ou já utilizado. Gere outro no CRM.",
                    409=>"O CRM aceitou o código, mas não concluiu o vínculo. Tente novamente ou gere outro código.",
                    429=>"Muitas tentativas. Tente novamente em instantes.",
                    _=>"Serviço de pareamento indisponível (HTTP "+(int)response.StatusCode+")."
                });
                var linked=await response.Content.ReadFromJsonAsync<SourceConfig>()??throw new InvalidOperationException("Resposta de pareamento inválida.");
                if(linked.Kind!="crm"||linked.Url.TrimEnd('/')!="https://wmjmtcjpunmzvonlkjcu.supabase.co")throw new InvalidOperationException("Projeto de pareamento inválido.");
                crm=linked;pairingCode.Clear();description.Text="Pareamento recebido. Salve as configurações.";
            }
            if(crm!=null){
                crm=crm with {AllowedPrinters=selected,OperatingStartHour=(int)start.Value,OperatingEndHour=(int)end.Value,Enabled=crmEnabled.Checked};
                if(crm.Enabled){using var validationGate=new SemaphoreSlim(1,1);_=new RemotePrintWorker(crm,_=>{},validationGate);}
                sources.Add(crm);
            }else if(crmEnabled.Checked)throw new InvalidOperationException("Cole o código gerado na Central de impressão.");
            if(fila!=null){fila=fila with {Enabled=filaEnabled.Checked};if(fila.Enabled){using var validationGate=new SemaphoreSlim(1,1);_=new RemotePrintWorker(fila,_=>{},validationGate);}sources.Add(fila);}
            if(sources.Count==0)throw new InvalidOperationException("Importe ao menos uma configuração.");
            if(MessageBox.Show(this,"Após salvar, feche e abra o agente quando não houver impressões em andamento. A Fila não precisa estar configurada.","Salvar configuração",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
            ServerConfigStore.Save(new RemoteConfig(sources.ToArray()));saving=false;DialogResult=DialogResult.OK;Close();
        }catch(Exception e){MessageBox.Show(this,e is InvalidOperationException or ArgumentException?e.Message:e is HttpRequestException or TaskCanceledException?"Falha de comunicação com o CRM. Confira a internet e tente novamente.":"Não foi possível salvar a configuração protegida.","Union Print Agent",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        finally{saving=false;save.Enabled=true;}
    }
}
