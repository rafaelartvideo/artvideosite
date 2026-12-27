#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif
#ifndef AppSource
  #error AppSource must point to the folder with the published Union World files
#endif
#ifndef SetupOutput
  #error SetupOutput must point to the installer output directory
#endif

[Setup]
AppId={{7B1F7D5E-3C0A-4E55-9C0B-5A0D6D2D9A41}
AppName=Union World
AppVersion={#MyAppVersion}
AppPublisher=Union World
AppPublisherURL=https://unionworld.com.br
AppSupportURL=https://unionworld.com.br
DefaultDirName={localappdata}\UnionWorld\Windows\app
DisableDirPage=yes
UsePreviousAppDir=no
DefaultGroupName=Union World
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
MinVersion=10.0.17763
OutputDir={#SetupOutput}
OutputBaseFilename=UnionWorld-Windows-Setup
UninstallDisplayIcon={app}\UnionWorld.exe
UninstallDisplayName=Union World
AppMutex=Local\UnionWorld.Agent
SetupMutex=Local\UnionWorld.Windows.Setup
CloseApplications=no
RestartApplications=no
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
VersionInfoVersion={#MyAppVersion}
VersionInfoCompany=Union World
VersionInfoDescription=Instalador do Union World para Windows
VersionInfoProductName=Union World
UsePreviousTasks=yes

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "startup"; Description: "Iniciar o agente automaticamente com o Windows"; GroupDescription: "Opções adicionais:"

[Files]
Source: "{#AppSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Union World"; Filename: "{app}\UnionWorld.exe"; WorkingDir: "{app}"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "UnionWorldAgent"; ValueData: """{app}\UnionWorld-Agent.exe"" --background"; Flags: uninsdeletevalue; Tasks: startup

[Run]
; Atualização silenciosa: o agente volta a rodar sozinho (instalação interativa abre o aplicativo pela caixa acima).
Filename: "{app}\UnionWorld-Agent.exe"; Parameters: "--background"; Flags: nowait runasoriginaluser skipifnotsilent
Filename: "{app}\UnionWorld.exe"; Description: "Abrir o Union World"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallDelete]
; Ao desinstalar, saem também a cópia do atualizador, os pacotes baixados e o backup de reversão (centenas de MB). Credenciais, vínculo
; e preferências ficam de propósito: reinstalar não exige vincular de novo. Atualizar não passa por aqui (é uma instalação por cima).
Type: filesandordirs; Name: "{localappdata}\UnionWorld\Windows\updater"
Type: filesandordirs; Name: "{localappdata}\UnionWorld\Windows\updates"
Type: filesandordirs; Name: "{localappdata}\UnionWorld\Windows\rollback"
