@echo off
rem Usage: build.cmd [output.exe]   The exe contains the WebView2 libraries, the web page and the default settings.
setlocal enabledelayedexpansion
cd /d "%~dp0"
set CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
set OUT=%~1
if "%OUT%"=="" set OUT=HudWallpaper.exe
set RES=/resource:config.json,config.json
for %%f in (lib\*) do set RES=!RES! /resource:%%f,lib/%%~nxf
for %%f in (web\*) do set RES=!RES! /resource:%%f,web/%%~nxf
for %%f in (web\fonts\*) do set RES=!RES! /resource:%%f,web/fonts/%%~nxf
"%CSC%" /nologo /optimize+ /target:winexe /platform:x64 "/out:%OUT%" ^
 /win32manifest:src\app.manifest /win32icon:src\app.ico %RES% ^
 /r:lib\Microsoft.Web.WebView2.Core.dll /r:lib\Microsoft.Web.WebView2.WinForms.dll ^
 /r:System.Web.Extensions.dll /r:System.Net.Http.dll /r:System.Xml.dll /r:System.Xml.Linq.dll ^
 src\*.cs || exit /b 1
echo Build OK: %OUT%
