@echo off
rem Started by Chrome or Edge (native messaging). Nothing but the protocol may reach stdout.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0host.ps1"
