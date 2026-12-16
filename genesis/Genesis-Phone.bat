@echo off
rem Same as Genesis.bat, but also serves the observatory to phones/tablets on your Wi-Fi.
rem An access key is generated each launch; use the full link printed in the window.
call "%~dp0Genesis.bat" --lan %*
