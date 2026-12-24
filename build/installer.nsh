; electron-builder's installer keeps a copy of itself for updates, and its uninstaller leaves it.
; An update runs the old uninstaller first and still needs the copy.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\plyst-updater"
  ${endIf}
!macroend
