# 從此有你 3D 工作站（正式站）：這個視窗開著，就會自動接飼主的 3D 任務；要停止就關掉視窗。
Set-Location $PSScriptRoot
$Host.UI.RawUI.WindowTitle = "從此有你 3D 工作站"
Write-Host "=============================================="
Write-Host "  從此有你 3D 工作站（正式站）"
Write-Host "  這個視窗開著，就會自動接飼主的 3D 任務。"
Write-Host "  要停止：直接關掉這個視窗。"
Write-Host "=============================================="
Write-Host "開始等任務（每 30 秒檢查一次）。AI 四視圖會在這台電腦用 Docker 做（程式會自己開 Docker）；其他用 Hugging Face 上的 TRELLIS.2。"
$env:PYTHONUTF8 = "1"
$env:PYTHONUNBUFFERED = "1"
python worker.py --prod
Write-Host ""
Write-Host "工作站停止了。"
