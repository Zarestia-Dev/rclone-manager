!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --remove-windows-startup-task' $R0
      DetailPrint "Windows startup task cleanup exit code: $R0"
  ${EndIf}
  Delete "$APPDATA\Microsoft\Windows\SendTo\* (RClone Manager).lnk"
  DeleteRegKey HKCU "Software\Classes\*\shell\RCloneManager"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\RCloneManager"
!macroend
