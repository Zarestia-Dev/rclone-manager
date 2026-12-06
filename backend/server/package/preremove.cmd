@echo off
rem Run by the MSI before it removes the files on uninstall (not on an upgrade): the
rem executable removes the Task Scheduler task of an early start at sign-in, which
rem names it. A failure must not stop the uninstall, so this always succeeds.
setlocal
set "folder="
for /f "tokens=2,*" %%a in ('reg query "HKLM\Software\Zarestia Dev\RClone Manager Server" /v MsiInstallFolder /reg:64 2^>nul ^| find "MsiInstallFolder"') do set "folder=%%b"
if not defined folder if defined ProgramW6432 set "folder=%ProgramW6432%\RClone Manager Server\"
if not defined folder set "folder=%ProgramFiles%\RClone Manager Server\"
if exist "%folder%rclone-manager-server.exe" "%folder%rclone-manager-server.exe" --remove-windows-startup-task
exit /b 0
