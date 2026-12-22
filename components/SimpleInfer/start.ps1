# Start Ollama (H: models) and SimpleInfer gateway if not already listening.
$ErrorActionPreference = 'Continue'
$ollamaExe = "H:\AI\Ollama\runtime\ollama.exe"
$inferDir = "H:\ai_works\SimpleMcpServer\components\SimpleInfer"
function Test-Port($p) { return [bool](Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) }
if (-not (Test-Port 11434)) {
  $env:OLLAMA_MODELS = "H:\AI\Ollama\models"; $env:OLLAMA_HOST = "127.0.0.1:11434"
  Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WorkingDirectory "H:\AI\Ollama" -WindowStyle Hidden -Environment @{ OLLAMA_MODELS="H:\AI\Ollama\models"; OLLAMA_HOST="127.0.0.1:11434" } | Out-Null
  for ($i=0; $i -lt 30; $i++) { Start-Sleep -Seconds 1; if (Test-Port 11434) { break } }
}
if (-not (Test-Port 11435)) { Start-Process -FilePath "node" -ArgumentList "server.mjs" -WorkingDirectory $inferDir -WindowStyle Hidden | Out-Null; Start-Sleep -Seconds 1 }
try { $h=Invoke-RestMethod http://127.0.0.1:11435/health -TimeoutSec 3; Write-Output ("SimpleInfer ok=" + $h.ok + " backend=" + $h.backend + " port=11435") } catch { Write-Output "SimpleInfer start failed: $($_.Exception.Message)" }
