@echo off
rem Start GENESIS so your phone can open it too (same Wi-Fi, or anywhere with Tailscale).
call "%~dp0Genesis.bat" --phone %*
