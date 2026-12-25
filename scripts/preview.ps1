[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
Set-Location (Split-Path -Parent $PSScriptRoot)

try {
    Write-Host "[1/3] 正在构建网站..." -ForegroundColor Cyan
    python -m zensical build -f mkdocs.yml
    if ($LASTEXITCODE -ne 0) { throw "zensical build 失败" }

    Write-Host "[2/3] 正在注入笔记时间并加密 Inspiration..." -ForegroundColor Cyan
    python scripts/encrypt_site.py
    if ($LASTEXITCODE -ne 0) { throw "encrypt_site.py 失败" }

    Write-Host "[3/3] 启动本地预览：http://127.0.0.1:8001/" -ForegroundColor Green
    Write-Host "（关闭本窗口即可停止预览）`n"
    Start-Process "http://127.0.0.1:8001/"
    python scripts/serve.py
}
catch {
    Write-Host "`n出错了：$($_.Exception.Message)" -ForegroundColor Red
    Read-Host "按回车键关闭窗口" | Out-Null
}
