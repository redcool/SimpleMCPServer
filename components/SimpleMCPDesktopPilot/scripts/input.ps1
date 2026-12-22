param([Parameter(Mandatory=$true)][string]$ActionFile)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DesktopPilotNative {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  public const uint INPUT_KEYBOARD = 1;
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const uint KEYEVENTF_UNICODE = 0x0004;
  public static void TypeUnicode(string text) {
    foreach (char ch in text) {
      var down = new INPUT[1]; down[0].type = INPUT_KEYBOARD; down[0].u.ki.wScan = (ushort)ch; down[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
      SendInput(1, down, Marshal.SizeOf(typeof(INPUT)));
      var up = new INPUT[1]; up[0].type = INPUT_KEYBOARD; up[0].u.ki.wScan = (ushort)ch; up[0].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
      SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
      System.Threading.Thread.Sleep(15);
    }
  }
}
"@
$action = Get-Content -Raw -Encoding UTF8 $ActionFile | ConvertFrom-Json
$type = [string]$action.type
$result = @{ ok = $true; type = $type }
switch ($type) {
  'move' {
    $x = [int]$action.x; $y = [int]$action.y
    [DesktopPilotNative]::SetCursorPos($x, $y) | Out-Null
    $result.x = $x; $result.y = $y
  }
  'click' {
    if ($null -ne $action.x -and $null -ne $action.y) {
      $x = [int]$action.x; $y = [int]$action.y
      [DesktopPilotNative]::SetCursorPos($x, $y) | Out-Null
      $result.x = $x; $result.y = $y
    }
    $right = ([string]$action.button -eq 'right')
    if ($right) {
      [DesktopPilotNative]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
      [DesktopPilotNative]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
    } else {
      [DesktopPilotNative]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
      [DesktopPilotNative]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    }
  }
  'scroll' {
    $delta = if ($null -ne $action.delta) { [int]$action.delta } else { 120 }
    [DesktopPilotNative]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero)
    $result.delta = $delta
  }
  'type' {
    $text = [string]$action.text
    [DesktopPilotNative]::TypeUnicode($text)
    $result.chars = $text.Length
  }
  'press' {
    $key = ([string]$action.key).ToLowerInvariant()
    $vk = @{ enter = 0x0D; esc = 0x1B; escape = 0x1B; tab = 0x09; space = 0x20; backspace = 0x08; delete = 0x2E; up = 0x26; down = 0x28; left = 0x25; right = 0x27; home = 0x24; end = 0x23; pageup = 0x21; pagedown = 0x22; ctrl = 0x11; control = 0x11; alt = 0x12; shift = 0x10; win = 0x5B; lwin = 0x5B; f5 = 0x74; f11 = 0x7A; f12 = 0x7B }
    $parts = $key -split '\+'
    $main = $parts[-1]
    $mods = @()
    if ($parts.Length -gt 1) {
      foreach ($m in $parts[0..($parts.Length - 2)]) {
        if ($vk.ContainsKey($m)) { $mods += [byte]$vk[$m] } else { throw "unsupported modifier: $m" }
      }
    }
    if ($vk.ContainsKey($main)) { $code = [byte]$vk[$main] }
    elseif ($main.Length -eq 1) { $code = [byte][char]::ToUpperInvariant($main[0]) }
    else { throw "unsupported key: $main" }
    foreach ($m in $mods) { [DesktopPilotNative]::keybd_event($m, 0, 0, [UIntPtr]::Zero) }
    [DesktopPilotNative]::keybd_event($code, 0, 0, [UIntPtr]::Zero)
    [DesktopPilotNative]::keybd_event($code, 0, 2, [UIntPtr]::Zero)
    for ($i = $mods.Count - 1; $i -ge 0; $i--) { [DesktopPilotNative]::keybd_event($mods[$i], 0, 2, [UIntPtr]::Zero) }
    $result.key = $key
  }
  'wait' {
    $ms = if ($null -ne $action.ms) { [int]$action.ms } else { 200 }
    if ($ms -gt 0 -and $ms -le 10000) { Start-Sleep -Milliseconds $ms }
    $result.ms = $ms
  }
  default { throw "unsupported action type: $type" }
}
[Console]::Out.WriteLine(($result | ConvertTo-Json -Compress))
