; Neo Launcher - extra NSIS installer steps (electron-builder: nsis.include)
;
; 1. The installer is per-machine (Program Files). Old versions could be installed
;    "for me only" into %LOCALAPPDATA%\Programs. electron-builder runs that old uninstaller,
;    but if it fails, the old copy and its shortcuts stay - and the user keeps starting the
;    OLD code from them. So leftovers of the per-user copy are removed here explicitly.
; 2. Chromium runs its helper processes in a sandbox (AppContainer / LPAC). They must be able
;    to read the program folder: ALL APPLICATION PACKAGES (S-1-15-2-1) and
;    ALL RESTRICTED APPLICATION PACKAGES (S-1-15-2-2). Program Files grants this by default;
;    the grant below covers a custom install folder.

!macro neoRemoveUserCopy DIR
  ${If} "${DIR}" != "$INSTDIR"
  ${AndIf} ${FileExists} "${DIR}\${APP_EXECUTABLE_FILENAME}"
    DetailPrint "Removing old per-user copy: ${DIR}"
    RMDir /r "${DIR}"
  ${EndIf}
!macroend

!macro customInit
  ; any running copy (also from other folders) keeps old files locked and the single-instance lock
  nsExec::Exec 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 500
!macroend

!macro customInstall
  DetailPrint "Granting Chromium sandbox read access to $INSTDIR"
  nsExec::ExecToLog 'icacls "$INSTDIR" /grant *S-1-15-2-1:(OI)(CI)(RX) *S-1-15-2-2:(OI)(CI)(RX) /C /Q'
  Pop $0

  ${If} $installMode == "all"
    SetShellVarContext current
    !insertmacro neoRemoveUserCopy "$LOCALAPPDATA\Programs\${APP_FILENAME}"
    !insertmacro neoRemoveUserCopy "$LOCALAPPDATA\Programs\neo-launcher"
    ; per-user shortcuts and registration of the old copy (new shortcuts are for all users)
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
    DeleteRegKey HKCU "${INSTALL_REGISTRY_KEY}"
    SetShellVarContext all
  ${EndIf}
!macroend
