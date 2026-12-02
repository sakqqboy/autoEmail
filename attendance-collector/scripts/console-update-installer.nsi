Unicode true
RequestExecutionLevel admin
Name "TCF Connect Data Service Update"
OutFile "${SETUP}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "TCF Connect Data Service"
VIAddVersionKey "FileDescription" "TCF Connect Data Service Production Update"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "TCF"
ShowInstDetails show
AutoCloseWindow true
!include x64.nsh
Page instfiles
Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\TCF Update"
  File /r "${BUNDLE}\*"
  StrCpy $1 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${If} ${RunningX64}
    StrCpy $1 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  DetailPrint "Checking the existing installation and applying the signed patch..."
  nsExec::ExecToStack '"$1" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$OUTDIR\Update Data Service.ps1"'
  Pop $0
  Pop $1
  DetailPrint "$1"
  StrCmp $0 "0" done
  SetErrorLevel 1
  IfSilent +2
  MessageBox MB_ICONSTOP "The update did not complete. $1"
  Abort
  done:
SectionEnd
