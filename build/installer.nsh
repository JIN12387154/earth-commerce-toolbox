; Windows denies write access to a mapped executable. Check only this installation.
!macro customCheckAppRunning
  Push $0
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p .r0'
    ${If} $0 == -1
      MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出这个目录中的工作箱，然后重新运行安装或卸载程序。" /SD IDOK
      Pop $0
      SetErrorLevel 2
      Quit
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
  Pop $0
!macroend
