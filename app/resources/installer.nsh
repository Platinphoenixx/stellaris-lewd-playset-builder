; A clean uninstall (2026-11-22). Before the uninstaller removes anything, it starts the app with --uninstall: the app asks,
; one Windows dialog per kind of thing it made (the launcher playsets it made, merge patches and merged mods, mods it
; downloaded from LoversLab, its own data), removes what the player chose and says by its exit code what comes next:
;   0 = done, keep the data folder   1 = done, remove the data folder (the app holds its files while it runs)
;   2 = the player cancelled the uninstall   anything else / not started = ask here about the data folder only
; Not on an update (the old version is uninstalled then), not in a silent uninstall, not with --delete-app-data (that
; switch removes the data folder anyway).
!macro customUnInstall
  ${ifNot} ${isUpdated}
  ${IfNot} ${Silent}
    ClearErrors
    ${GetParameters} $R0
    ${GetOptions} $R0 "--delete-app-data" $R1
    ${if} ${Errors}
      ClearErrors
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --uninstall' $R2
      ${if} ${Errors}
        StrCpy $R2 "3"
      ${endif}
      ${if} $R2 == "2"
        Quit
      ${elseif} $R2 == "1"
        ; the app's helper processes end a moment after the app
        Sleep 1500
        RMDir /r "$APPDATA\stellaris-lewd-playset-builder"
      ${elseif} $R2 != "0"
        ${if} ${FileExists} "$APPDATA\stellaris-lewd-playset-builder\*.*"
          MessageBox MB_YESNO|MB_ICONQUESTION "Also remove the app's own data?$\r$\n$\r$\nYour picks and settings, the LoversLab login and the backups of the launcher database ($APPDATA\stellaris-lewd-playset-builder)." /SD IDNO IDNO +2
          RMDir /r "$APPDATA\stellaris-lewd-playset-builder"
        ${endif}
      ${endif}
    ${endif}
  ${EndIf}
  ${endIf}
!macroend
