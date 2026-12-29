@echo off
rem HUD Wallpaper installer. Installs for the current user only, no administrator rights needed.
rem   install.bat              install or update
rem   install.bat /uninstall   remove the program and its settings
setlocal
title HUD Wallpaper Setup
set "APP=HudWallpaper"
set "SRC=%~dp0%APP%.exe"
set "DEST=%LOCALAPPDATA%\Programs\%APP%"
set "DATA=%LOCALAPPDATA%\%APP%"
set "RUN=HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
if not defined LOCALAPPDATA echo LOCALAPPDATA is not set.& goto fail
if /i "%~1"=="/uninstall" goto uninstall

if not exist "%SRC%" echo %APP%.exe must be in the same folder as install.bat.& goto fail

rem The Microsoft Edge WebView2 Runtime draws the wallpaper. Windows 11 already has it.
set "WV=Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
reg query "HKLM\SOFTWARE\WOW6432Node\%WV%" /v pv >nul 2>&1 && goto runtime_ok
reg query "HKCU\Software\%WV%" /v pv >nul 2>&1 && goto runtime_ok
echo Microsoft Edge WebView2 Runtime is missing.
echo The Microsoft download page opens now. Install it, then run install.bat again.
start "" "https://developer.microsoft.com/microsoft-edge/webview2/"
goto fail

:runtime_ok
echo Closing the running copy...
start "" /wait "%SRC%" --exit
if not exist "%DEST%" mkdir "%DEST%"
set TRY=0
:copy
copy /y "%SRC%" "%DEST%\%APP%.exe" >nul 2>&1 && goto copied
set /a TRY+=1
if %TRY% geq 15 echo Cannot write to "%DEST%".& goto fail
ping -n 2 127.0.0.1 >nul
goto copy

:copied
reg add "%RUN%" /v "%APP%" /t REG_SZ /d "\"%DEST%\%APP%.exe\"" /f >nul || goto fail
start "" "%DEST%\%APP%.exe" --wait
echo.
echo Installed to "%DEST%".
echo It starts with Windows. Settings: right-click the HUD icon in the tray.
goto done

:uninstall
if exist "%DEST%\%APP%.exe" start "" /wait "%DEST%\%APP%.exe" --exit
reg delete "%RUN%" /v "%APP%" /f >nul 2>&1
set TRY=0
:remove
if exist "%DEST%" rmdir /s /q "%DEST%" 2>nul
if exist "%DATA%" rmdir /s /q "%DATA%" 2>nul
if not exist "%DEST%" if not exist "%DATA%" echo HUD Wallpaper was removed.& goto done
set /a TRY+=1
if %TRY% geq 15 echo Some files are still in use: "%DEST%" "%DATA%"& goto fail
ping -n 2 127.0.0.1 >nul
goto remove

:done
if not defined NOPAUSE pause
exit /b 0
:fail
if not defined NOPAUSE pause
exit /b 1
