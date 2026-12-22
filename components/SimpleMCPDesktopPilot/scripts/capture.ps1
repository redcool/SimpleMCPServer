param([Parameter(Mandatory=$true)][string]$OutputPath, [int]$MaxWidth = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bmp.Size)
  $dir = Split-Path -Parent $OutputPath
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $outW = $bounds.Width; $outH = $bounds.Height; $scaled = $null; $sg = $null
  if ($MaxWidth -gt 0 -and $bounds.Width -gt $MaxWidth) {
    $outW = $MaxWidth
    $outH = [int][math]::Round($bounds.Height * ($MaxWidth / $bounds.Width))
    $scaled = New-Object System.Drawing.Bitmap $outW, $outH
    $sg = [System.Drawing.Graphics]::FromImage($scaled)
    $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sg.DrawImage($bmp, 0, 0, $outW, $outH)
    $scaled.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } else {
    $bmp.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
  }
  $scale = $bounds.Width / [double]$outW
  [Console]::Out.WriteLine((@{
    ok = $true; width = $outW; height = $outH;
    originalWidth = $bounds.Width; originalHeight = $bounds.Height;
    scale = $scale; screenLeft = $bounds.Left; screenTop = $bounds.Top;
    path = $OutputPath
  } | ConvertTo-Json -Compress))
} finally {
  if ($sg) { $sg.Dispose() }
  if ($scaled) { $scaled.Dispose() }
  $g.Dispose()
  $bmp.Dispose()
}
