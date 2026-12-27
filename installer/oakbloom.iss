; Oakbloom AI - Windows setup program (2.29), built with Inno Setup 6 (https://jrsoftware.org/isinfo.php).
; Build: iscc /DAppVersion=2.29.0 /DPayloadDir=<unpacked oakbloom-2.29.0 folder> /DOutDir=<out> oakbloom.iss
; The GitHub Actions workflow .github/workflows/windows-installer.yml does this from the release zip.
;
; The setup program is unsigned. With Smart App Control off, Windows shows SmartScreen ("More info -> Run anyway").
; With Smart App Control on, Windows blocks it; the one-line PowerShell install (install/install.ps1) works there.
;
; What it does: per-user, no admin rights. It unpacks the release into a temporary folder and runs its start.ps1
; (hidden, -Quiet -NoFailBox -NoWindow), which downloads and checks the signed Node.js, installs Oakbloom into
; %LOCALAPPDATA%\Oakbloom2, makes the shortcuts and starts Oakbloom - like "Install Oakbloom.cmd". 2.30.1: the window
; opens from the last page ("Open Oakbloom AI", ticked), not while the setup program is still showing.
; 2.30: start.ps1 itself adds the "Oakbloom AI" entry in Settings -> Apps (for every install route), so this setup
; program registers no uninstaller of its own; uninstalling there runs Oakbloom's uninstall.ps1, which asks per item.

#ifndef AppVersion
  #error Pass /DAppVersion=x.y.z
#endif
#ifndef PayloadDir
  #error Pass /DPayloadDir=<unpacked release folder>
#endif
#ifndef OutDir
  #define OutDir "."
#endif

[Setup]
AppId={{D3836254-D878-41F5-AFFB-FC9E87DD9AC5}
AppName=Oakbloom AI
AppVersion={#AppVersion}
AppVerName=Oakbloom AI {#AppVersion}
AppPublisher=Oakbloom AI
AppPublisherURL=https://github.com/oakbloom/oakbloom-ai
AppSupportURL=https://github.com/oakbloom/oakbloom-ai/issues
AppUpdatesURL=https://github.com/oakbloom/oakbloom-ai/releases
VersionInfoVersion={#AppVersion}
VersionInfoDescription=Oakbloom AI setup
PrivilegesRequired=lowest
CreateAppDir=no
Uninstallable=no
DisableProgramGroupPage=yes
DisableReadyPage=yes
LicenseFile={#PayloadDir}\LICENSE
SetupIconFile={#PayloadDir}\core\oakbloom.ico
WizardStyle=modern
OutputDir={#OutDir}
OutputBaseFilename=OakbloomSetup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
CloseApplications=no
; 2.161.1: Inno Setup 6.7 turns on Windows' RedirectionGuard for itself, and a setup program without admin rights hands it
; on to everything it starts: Oakbloom Core, and through it uv, which then may not open its own Python folder (a junction):
; "untrusted mount point (os error 448)". The guard protects setup programs that run as administrator; this one never does.
#if VER >= EncodeVer(6,7,0)
RedirectionGuard=no
#endif

[Messages]
WelcomeLabel2=This installs Oakbloom AI {#AppVersion}, a private AI assistant that runs on your own PC.%n%nSetup downloads the official Node.js (about 30 MB) once. Models are chosen and downloaded later, inside Oakbloom.%n%nNo administrator rights are needed.
FinishedLabel=Oakbloom AI is installed. From now on, start it from the "Oakbloom AI" shortcut on the desktop or in the Start menu.

[Files]
; The release itself goes to a temporary folder; start.ps1 copies it into %LOCALAPPDATA%\Oakbloom2\app.
Source: "{#PayloadDir}\*"; DestDir: "{tmp}\oakbloom"; Flags: recursesubdirs createallsubdirs ignoreversion

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{localappdata}\Oakbloom2\app\start.ps1"" -Quiet"; Description: "Open Oakbloom AI"; Flags: postinstall nowait skipifsilent runhidden; Check: SetupOk

[Code]
var
  SetupFailed: Boolean;

function PowerShellExe(): String;
begin
  Result := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  Args: String;
begin
  if CurStep = ssPostInstall then
  begin
    WizardForm.StatusLabel.Caption := 'Setting up Oakbloom: downloading and checking Node.js, then starting Oakbloom...';
    WizardForm.ProgressGauge.Style := npbstMarquee;
    Args := '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + ExpandConstant('{tmp}\oakbloom\start.ps1') + '" -Quiet -NoFailBox -NoWindow';
    if not Exec(PowerShellExe(), Args, ExpandConstant('{tmp}\oakbloom'), SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
    begin
      WizardForm.ProgressGauge.Style := npbstNormal;
      MsgBox('Oakbloom could not finish its setup (code ' + IntToStr(Code) + ').' + #13#10#13#10 +
        'Its log is in ' + ExpandConstant('{localappdata}\Oakbloom2\logs') + '.' + #13#10 +
        'You can try again, or use the one-line install from https://github.com/oakbloom/oakbloom-ai.', mbError, MB_OK);
      SetupFailed := True;
    end;
    WizardForm.ProgressGauge.Style := npbstNormal;
  end;
end;

function SetupOk(): Boolean;
begin
  Result := not SetupFailed;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and SetupFailed then
    WizardForm.FinishedLabel.Caption := 'Oakbloom''s setup did not finish, so Oakbloom is not ready yet. Its log is in ' +
      ExpandConstant('{localappdata}\Oakbloom2\logs') + '. Run this setup again, or use the one-line install from https://github.com/oakbloom/oakbloom-ai.';
end;
