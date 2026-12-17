; Preserve electron-builder's full process-path check on Windows; avoid Wine's PowerShell stub.
!macro customCheckAppRunning
  System::Call 'kernel32::GetModuleHandle(t "ntdll.dll")p.r0'
  System::Call 'kernel32::GetProcAddress(p r0, t "wine_get_version")p.r1'
  ${If} $1 == 0
    !insertmacro IS_POWERSHELL_AVAILABLE
  ${Else}
    ; In electron-builder, 1 selects the tasklist/taskkill fallback macros.
    StrCpy $IsPowerShellAvailable 1
  ${EndIf}
!macroend

; Uninstall: close the running app first, or files it holds open stay behind.
; The override above disables the template's running-app check, so this hook closes the app directly.
!macro customUnInit
  nsExec::Exec `taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"`
  Pop $0
  Sleep 1000
!macroend
