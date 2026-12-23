param([Parameter(Mandatory=$true)][string]$OutputPath, [int]$MaxWidth = 0, [string]$Scope = 'screen')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class DesktopPilotCapture {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT rect, int size);
  public static RECT GetActiveRect() {
    IntPtr h = GetForegroundWindow();
    RECT r = new RECT();
    if (h == IntPtr.Zero) return r;
    try { if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) == 0) return r; } catch {}
    GetWindowRect(h, out r);
    return r;
  }
  public static string GetActiveTitle() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "";
    var sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString();
  }
}
"@
$useWindow = ($Scope -eq 'activeWindow')
$left = 0; $top = 0; $srcW = 0; $srcH = 0; $title = ''
if ($useWindow) {
  $r = [DesktopPilotCapture]::GetActiveRect()
  $title = [DesktopPilotCapture]::GetActiveTitle()
  $left = $r.Left; $top = $r.Top; $srcW = $r.Right - $r.Left; $srcH = $r.Bottom - $r.Top
}
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
if ($srcW -lt 32 -or $srcH -lt 32) {
  $left = $bounds.Left; $top = $bounds.Top; $srcW = $bounds.Width; $srcH = $bounds.Height; $Scope = 'screen'; $title = ''
}
$bmp = New-Object System.Drawing.Bitmap $srcW, $srcH
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($left, $top, 0, 0, $bmp.Size)
  $dir = Split-Path -Parent $OutputPath
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $outW = $srcW; $outH = $srcH; $scaled = $null; $sg = $null
  if ($MaxWidth -gt 0 -and $srcW -gt $MaxWidth) {
    $outW = $MaxWidth
    $outH = [int][math]::Round($srcH * ($MaxWidth / $srcW))
    $scaled = New-Object System.Drawing.Bitmap $outW, $outH
    $sg = [System.Drawing.Graphics]::FromImage($scaled)
    $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sg.DrawImage($bmp, 0, 0, $outW, $outH)
    $scaled.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } else {
    $bmp.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
  }
  $scale = $srcW / [double]$outW
  [Console]::Out.WriteLine((@{
    ok = $true; width = $outW; height = $outH;
    originalWidth = $srcW; originalHeight = $srcH;
    scale = $scale; screenLeft = $left; screenTop = $top;
    scope = $Scope; windowTitle = $title;
    path = $OutputPath
  } | ConvertTo-Json -Compress))
} finally {
  if ($sg) { $sg.Dispose() }
  if ($scaled) { $scaled.Dispose() }
  $g.Dispose()
  $bmp.Dispose()
}
