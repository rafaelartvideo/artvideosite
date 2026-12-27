#ifndef MyAppVersion
  #define MyAppVersion "1.1.0"
#endif
#ifndef AgentSource
  #error AgentSource must point to the published agent executable
#endif
#ifndef SetupOutput
  #error SetupOutput must point to the installer output directory
#endif

[Setup]
AppId={{E2642FC1-5B90-4CC9-ACB5-BAE36C68CCF8}
AppName=Union Print Agent
AppVersion={#MyAppVersion}
AppPublisher=Union World
AppPublisherURL=https://unionworld.com.br
AppSupportURL=https://unionworld.com.br
DefaultDirName={localappdata}\UnionWorld\PrintAgent\app
DisableDirPage=yes
UsePreviousAppDir=no
DefaultGroupName=Union World
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
MinVersion=10.0
OutputDir={#SetupOutput}
OutputBaseFilename=UnionWorld-PrintAgent-Setup
UninstallDisplayIcon={app}\UnionWorld-PrintAgent.exe
UninstallDisplayName=Union Print Agent
AppMutex=Local\UnionWorld.PrintAgent
SetupMutex=Local\UnionWorld.PrintAgent.Setup
CloseApplications=no
RestartApplications=no
DisableWelcomePage=no
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
VersionInfoVersion={#MyAppVersion}
VersionInfoCompany=Union World
VersionInfoDescription=Instalador do Union Print Agent
VersionInfoProductName=Union Print Agent
UsePreviousTasks=no

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "startup"; Description: "Iniciar automaticamente com o Windows"; GroupDescription: "Opções adicionais:"
Name: "desktopicon"; Description: "Criar atalho na área de trabalho"; GroupDescription: "Opções adicionais:"; Flags: unchecked

[Files]
Source: "{#AgentSource}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\Union Print Agent"; Filename: "{app}\UnionWorld-PrintAgent.exe"; WorkingDir: "{app}"
Name: "{userstartup}\Union Print Agent"; Filename: "{app}\UnionWorld-PrintAgent.exe"; Parameters: "--background"; WorkingDir: "{app}"; Tasks: startup
Name: "{userdesktop}\Union Print Agent"; Filename: "{app}\UnionWorld-PrintAgent.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\UnionWorld-PrintAgent.exe"; Description: "Abrir o Union Print Agent"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallDelete]
Type: files; Name: "{userstartup}\Union Print Agent.lnk"
Type: files; Name: "{userprograms}\Union Print Agent.lnk"
Type: files; Name: "{userdesktop}\Union Print Agent.lnk"
Type: files; Name: "{app}\UnionWorld-PrintAgent.exe.previous"

[Code]
function HasExplicitTasks: Boolean;
var
  I: Integer;
  Arg: String;
begin
  Result := False;
  for I := 1 to ParamCount do begin
    Arg := Uppercase(ParamStr(I));
    if (Pos('/TASKS=', Arg) = 1) or (Pos('/MERGETASKS=', Arg) = 1) or (Pos('/LOADINF=', Arg) = 1) then begin
      Result := True;
      exit;
    end;
  end;
end;

var
  ShortcutDefaultsApplied: Boolean;

procedure CurPageChanged(CurPageID: Integer);
var
  Tasks: String;
begin
  { The task list is populated after InitializeWizard. Apply once, before
    the user makes choices, including the silent wizard path. }
  if ShortcutDefaultsApplied or ((CurPageID <> wpSelectTasks) and (CurPageID <> wpReady)) then exit;
  ShortcutDefaultsApplied := True;
  { Preserve actual Windows shortcuts, including preferences changed in-app and legacy installations. }
  if FileExists(ExpandConstant('{localappdata}\UnionWorld\PrintAgent\app\UnionWorld-PrintAgent.exe')) and not HasExplicitTasks then begin
    if FileExists(ExpandConstant('{userstartup}\Union Print Agent.lnk')) then
      Tasks := 'startup'
    else Tasks := '!startup';
    if FileExists(ExpandConstant('{userdesktop}\Union Print Agent.lnk')) then
      Tasks := Tasks + ',desktopicon'
    else Tasks := Tasks + ',!desktopicon';
    WizardSelectTasks(Tasks);
    Log('Preserved shortcut preferences: ' + WizardSelectedTasks(False));
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  InstalledVersion: Int64;
  TargetVersion: Int64;
begin
  Result := '';
  if CompareText(ExpandConstant('{app}'), ExpandConstant('{localappdata}\UnionWorld\PrintAgent\app')) <> 0 then begin
    Result := 'O agente precisa ser instalado no diretório padrão do usuário Windows.';
    exit;
  end;
  if CheckForMutexes('Local\UnionWorld.PrintAgent') then begin
    Result := 'Aguarde a conclusão das impressões e use Sair no ícone do Union Print Agent, ao lado do relógio. Depois, tente novamente.';
    exit;
  end;
  TargetVersion := {#StrToVersion(MyAppVersion + ".0")};
  if GetPackedVersion(ExpandConstant('{app}\UnionWorld-PrintAgent.exe'), InstalledVersion) then
    if ComparePackedVersion(InstalledVersion, TargetVersion) > 0 then
      Result := 'Já existe uma versão mais recente instalada. Baixe o instalador atualizado.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    if not WizardIsTaskSelected('startup') then DeleteFile(ExpandConstant('{userstartup}\Union Print Agent.lnk'));
    if not WizardIsTaskSelected('desktopicon') then DeleteFile(ExpandConstant('{userdesktop}\Union Print Agent.lnk'));
  end;
end;
