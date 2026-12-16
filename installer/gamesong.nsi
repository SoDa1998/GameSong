; GameSong installer: per user, no admin rights. Built by build.sh with -DVERSION, -DSRC (dist\unpacked) and -DOUT.
Unicode true
SetCompressor /SOLID lzma
!include "MUI2.nsh"

Name "GameSong"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\GameSong"
InstallDirRegKey HKCU "Software\GameSong" "InstallDir"
RequestExecutionLevel user
BrandingText "GameSong ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "GameSong"
VIAddVersionKey "FileDescription" "GameSong installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_ICON "..\src-tauri\icons\icon.ico"
!define MUI_UNICON "..\src-tauri\icons\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\GameSong.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open GameSong"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\GameSong"

Function .onInit
  ; Close a running copy so its files can be replaced.
  nsExec::Exec 'taskkill /IM GameSong.exe'
  Sleep 500
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  ; Leftovers of the 1.x (Electron) install in the same folder.
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  Delete "$INSTDIR\*.pak"
  Delete "$INSTDIR\*.dat"
  Delete "$INSTDIR\*.bin"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\vk_swiftshader*"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\LICENSE*.txt"
  Delete "$INSTDIR\Uninstall GameSong.exe"
  File "${SRC}\GameSong.exe"
  File "${SRC}\WebView2Loader.dll"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\GameSong.lnk" "$INSTDIR\GameSong.exe"
  CreateShortcut "$DESKTOP\GameSong.lnk" "$INSTDIR\GameSong.exe"
  WriteRegStr HKCU "Software\GameSong" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "DisplayName" "GameSong"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "Publisher" "GameSong"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\GameSong.exe"
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM GameSong.exe'
  Sleep 500
  Delete "$INSTDIR\GameSong.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\GameSong.lnk"
  Delete "$DESKTOP\GameSong.lnk"
  DeleteRegKey HKCU "${UNINST}"
  DeleteRegKey HKCU "Software\GameSong"
  ; Your settings, history and downloads are kept (%APPDATA%\GameSong, Music\GameSong).
SectionEnd
