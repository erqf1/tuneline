; Windows: Tuneline unter "Öffnen mit" für Musikdateien, in den Standard-Apps auswählbar und "Mit Tuneline abspielen"
; im Kontextmenü. Den Standardwert von .<endung> und UserChoice fasst Tuneline nie an - die Standard-App bestimmst du.
; SHCTX = HKCU bei "Nur für mich" (Standard), HKLM nur bei "Für alle Benutzer".

!macro tunelineTypes CMD
  !insertmacro ${CMD} "mp3"
  !insertmacro ${CMD} "m4a"
  !insertmacro ${CMD} "aac"
  !insertmacro ${CMD} "flac"
  !insertmacro ${CMD} "wav"
  !insertmacro ${CMD} "ogg"
  !insertmacro ${CMD} "oga"
  !insertmacro ${CMD} "opus"
  !insertmacro ${CMD} "weba"
!macroend

!macro tunelineAddType EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Tuneline.${EXT}" ""
  WriteRegStr SHCTX "Software\Classes\Tuneline.${EXT}" "" "${EXT} (Tuneline)"
  WriteRegStr SHCTX "Software\Classes\Tuneline.${EXT}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\Tuneline.${EXT}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHCTX "Software\Tuneline\Capabilities\FileAssociations" ".${EXT}" "Tuneline.${EXT}"
!macroend

!macro tunelineRemoveType EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Tuneline.${EXT}"
  DeleteRegKey SHCTX "Software\Classes\Tuneline.${EXT}"
!macroend

; Desktop-Symbol: nur bei der Erst-Installation anlegen (wie bei Textline). Bei Updates nie anfassen - sonst springt
; es auf einen neuen Platz oder kommt nach dem Löschen wieder. electron-builder legt es deshalb gar nicht an.
!macro customInit
  Var /GLOBAL tunelineWasInstalled
  Push $R0
  StrCpy $tunelineWasInstalled "0"
  ${If} ${isUpdated}
    StrCpy $tunelineWasInstalled "1"
  ${EndIf}
  ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R0 != ""
    StrCpy $tunelineWasInstalled "1"
  ${EndIf}
  ReadRegStr $R0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R0 != ""
    StrCpy $tunelineWasInstalled "1"
  ${EndIf}
  Pop $R0
!macroend

!macro customInstall
  Push $0
  StrCpy $0 "Play with Tuneline"
  ${If} $LANGUAGE == 1031
    StrCpy $0 "Mit Tuneline abspielen"
  ${EndIf}
  DeleteRegKey SHCTX "Software\Tuneline\Capabilities\FileAssociations"
  !insertmacro tunelineTypes tunelineAddType
  WriteRegStr SHCTX "Software\Tuneline\Capabilities" "ApplicationName" "Tuneline"
  WriteRegStr SHCTX "Software\Tuneline\Capabilities" "ApplicationDescription" "$0"
  WriteRegStr SHCTX "Software\Tuneline\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Tuneline" "Software\Tuneline\Capabilities"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\audio\shell\Tuneline" "" "$0"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\audio\shell\Tuneline" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\audio\shell\Tuneline" "MultiSelectModel" "Player"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\audio\shell\Tuneline\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ${If} $tunelineWasInstalled == "0"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    ; gleiche AppUserModelID wie das Fenster (app.setAppUserModelId), sonst zwei Symbole in der Taskleiste
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  Pop $0
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro tunelineTypes tunelineRemoveType
    DeleteRegKey SHCTX "Software\Tuneline\Capabilities"
    DeleteRegKey /ifempty SHCTX "Software\Tuneline"
    DeleteRegValue SHCTX "Software\RegisteredApplications" "Tuneline"
    DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\audio\shell\Tuneline"
    ; Desktop-Symbol nur beim echten Deinstallieren entfernen, nie beim Update
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend
