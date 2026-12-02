Unicode true
RequestExecutionLevel user
!ifndef EDITION
!define EDITION "DEV"
!endif
Name "TCF Connect Data Service (${EDITION})"
OutFile "${SETUP}"
SetCompressor zlib
ShowInstDetails show
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "TCF Connect Data Service"
VIAddVersionKey "FileDescription" "TCF Connect Data Service ${EDITION} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "TCF"
!include MUI2.nsh
!include FileFunc.nsh
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$LOCALAPPDATA\Programs\TCF Connect Data Service\TCF Connect Data Service.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\Data Service"
  File /r "${BUNDLE}\*"
  ${GetParameters} $2
  ClearErrors
  ${GetOptions} $2 "/NoShortcuts" $3
  StrCpy $4 ""
  IfErrors +2
  StrCpy $4 "-NoShortcuts"
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$OUTDIR\Install.ps1" $4'
  Pop $0
  Pop $1
  DetailPrint "$1"
  StrCmp $0 "0" done
  IfSilent +2
  MessageBox MB_ICONSTOP "Installation could not finish.$\r$\n$1"
  SetErrorLevel 1
  Abort
  done:
SectionEnd
