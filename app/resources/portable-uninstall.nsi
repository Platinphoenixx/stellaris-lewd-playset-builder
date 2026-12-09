; The portable app's uninstall exe (2026-11-22, the maintainer: a clean uninstall through Windows' uninstaller and, for the
; portable app, an uninstall exe – both with the questions). Built next to the portable exe by scripts/portable-uninstaller.cjs
; (makensis from electron-builder's cache): finds the portable exe in its own folder, starts it with --uninstall (the app
; asks, one dialog per kind of thing it made, and removes what the player chose – main/uninstall.ts), removes the app's data
; folder when the player chose that (exit code 1), and offers to delete the portable exe. No window of its own.
Unicode true
!include LogicLib.nsh
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef OUT
  !define OUT "portable-uninstall.exe"
!endif
Name "Stellaris Lewd Playset Builder – uninstall"
Caption "Uninstall Stellaris Lewd Playset Builder"
OutFile "${OUT}"
!ifdef ICON
  Icon "${ICON}"
!endif
RequestExecutionLevel user
SilentInstall silent
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Stellaris Lewd Playset Builder"
VIAddVersionKey "FileDescription" "Uninstall the portable Stellaris Lewd Playset Builder"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Platinphoenixx"

!define TITLE "Uninstall Stellaris Lewd Playset Builder"
!define DATA "$APPDATA\stellaris-lewd-playset-builder"

Var app

Section
  ; the portable exe in this folder (the newest name wins when there are several)
  StrCpy $app ""
  FindFirst $0 $1 "$EXEDIR\Stellaris-Lewd-Playset-Builder-*-portable.exe"
  ${DoWhile} $1 != ""
    StrCpy $app "$EXEDIR\$1"
    FindNext $0 $1
  ${Loop}
  FindClose $0

  ; the app must not run meanwhile (its data folder is in use while it runs)
  ${Do}
    nsExec::Exec 'cmd.exe /d /c tasklist /FO CSV /NH | find /I "Stellaris Lewd Playset Builder.exe"'
    Pop $0
    ${If} $0 != "0"
      ${Break}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Stellaris Lewd Playset Builder is running. Close it, then try again." /SD IDCANCEL IDRETRY +2
    Quit
  ${Loop}

  ${If} $app == ""
    ${IfNot} ${FileExists} "${DATA}\*.*"
      MessageBox MB_OK|MB_ICONINFORMATION "The portable app was not found next to this file, and the app's own data is already gone.$\r$\n$\r$\nTo remove what the app made in your Stellaris folder (launcher playsets, merge patches, merged mods, downloaded mods), put this file into the folder with Stellaris-Lewd-Playset-Builder-…-portable.exe and run it again."
      Quit
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONQUESTION "The portable app was not found next to this file.$\r$\n$\r$\nTo remove what the app made in your Stellaris folder (launcher playsets, merge patches, merged mods, downloaded mods), put this file into the folder with Stellaris-Lewd-Playset-Builder-…-portable.exe and run it again.$\r$\n$\r$\nRemove only the app's own data now (picks, settings, LoversLab login, launcher backups)?" IDYES +2
    Quit
    RMDir /r "${DATA}"
    MessageBox MB_OK|MB_ICONINFORMATION "The app's own data was removed. You can delete this file now."
    Quit
  ${EndIf}

  ; the app asks and removes; its exit code: 0 done, 1 done + remove the data folder, 2 cancelled, else: ask here
  ClearErrors
  ExecWait '"$app" --uninstall' $0
  ${If} ${Errors}
    StrCpy $0 "3"
  ${EndIf}
  ${If} $0 == "2"
    Quit
  ${ElseIf} $0 == "1"
    Sleep 1500
    RMDir /r "${DATA}"
  ${ElseIf} $0 != "0"
  ${AndIf} ${FileExists} "${DATA}\*.*"
    MessageBox MB_YESNO|MB_ICONQUESTION "Also remove the app's own data?$\r$\n$\r$\nYour picks and settings, the LoversLab login and the backups of the launcher database (${DATA})." IDNO +2
    RMDir /r "${DATA}"
  ${EndIf}

  MessageBox MB_YESNO|MB_ICONQUESTION "Delete the portable app itself too?$\r$\n$\r$\n$app" IDNO done
    Sleep 1000
    Delete "$app"
  done:
  MessageBox MB_OK|MB_ICONINFORMATION "Done. You can delete this file now."
SectionEnd
