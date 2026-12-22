param([Parameter(Mandatory=$true)][string]$StopFile)
# Non-blocking emergency guard: watches ESC globally without suppressing any key/mouse event.
# Does NOT install an exclusive keyboard hook. On ESC it only writes StopFile and exits.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DesktopPilotGuard {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@
while ($true) {
  $state = [DesktopPilotGuard]::GetAsyncKeyState(0x1B)
  if (($state -band 0x8000) -ne 0) {
    Set-Content -Path $StopFile -Value "esc" -Encoding UTF8
    break
  }
  Start-Sleep -Milliseconds 50
}
