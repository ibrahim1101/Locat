Unicode true
RequestExecutionLevel user
Name "Locat ${ROLE}"
OutFile "target\packages\Locat-${ROLE}-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Locat ${ROLE}"
Icon "icons\icon.ico"
SetCompressor zlib
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Locat${ROLE}"
Section
 SetShellVarContext current
 !include "target\packages\${ROLE}-files.nsh"
 SetOutPath "$INSTDIR"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateShortCut "$DESKTOP\Locat ${ROLE}.lnk" "$INSTDIR\${EXE}"
 CreateShortCut "$SMPROGRAMS\Locat ${ROLE}.lnk" "$INSTDIR\${EXE}"
 WriteRegStr HKCU "${UNKEY}" "DisplayName" "Locat ${ROLE}"
 WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "1.0.0"
 WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
 SetShellVarContext current
 Delete "$DESKTOP\Locat ${ROLE}.lnk"
 Delete "$SMPROGRAMS\Locat ${ROLE}.lnk"
 !include "target\packages\${ROLE}-remove.nsh"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
 DeleteRegKey HKCU "${UNKEY}"
SectionEnd
