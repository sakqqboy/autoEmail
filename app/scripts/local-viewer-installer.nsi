Unicode true
RequestExecutionLevel user
Name "TCF Connect Local (DEV viewer)"
OutFile "${SETUP}"
Icon "${BUNDLE}\icon.ico"
SetCompressor zlib
ShowInstDetails show
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "TCF Connect Local"
VIAddVersionKey "FileDescription" "TCF Connect Local DEV viewer installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "TCF"
!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\Local viewer"
  File /r /x "Optional Remote Desktop" /x "Setup Remote Desktop.cmd" "${BUNDLE}\*"
  ${GetParameters} $2
  ClearErrors
  ${GetOptions} $2 "/NoShortcuts" $3
  StrCpy $4 ""
  IfErrors +2
  StrCpy $4 "/NoShortcuts"
  ${DisableX64FSRedirection}
  nsExec::ExecToStack '"$SYSDIR\cmd.exe" /D /S /C ""$OUTDIR\Install.bat" /silent $4"'
  ${EnableX64FSRedirection}
  Pop $0
  Pop $1
  DetailPrint "$1"
  StrCmp $0 "0" done
  failed:
  IfSilent +2
  MessageBox MB_ICONSTOP "$1"
  SetErrorLevel 1
  Abort
  done:
SectionEnd
