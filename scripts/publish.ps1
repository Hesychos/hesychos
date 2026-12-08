[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
Set-Location (Split-Path -Parent $PSScriptRoot)

try {
    $origin = git remote get-url origin 2>$null
    if (-not $origin) {
        Write-Host "还没有绑定 GitHub 远程仓库（origin）。" -ForegroundColor Yellow
        exit 1
    }

    $changes = git status --porcelain
    if (-not $changes) {
        Write-Host "当前没有任何改动需要发布。" -ForegroundColor Green
        exit 0
    }

    Write-Host "即将发布以下改动：" -ForegroundColor Cyan
    git status -s
    Write-Host ""

    $msg = Read-Host '请输入本次更新说明（直接回车默认为 "update site"）'
    if ([string]::IsNullOrWhiteSpace($msg)) {
        $msg = "update site"
    }

    Write-Host "`n[1/3] 添加改动..." -ForegroundColor Cyan
    git add .
    if ($LASTEXITCODE -ne 0) { throw "git add 失败" }

    Write-Host "[2/3] 提交本地记录..." -ForegroundColor Cyan
    git commit -m $msg
    if ($LASTEXITCODE -ne 0) { throw "git commit 失败" }

    Write-Host "[3/3] 推送到 GitHub（将自动触发网站部署）..." -ForegroundColor Cyan
    git push -u origin main
    if ($LASTEXITCODE -ne 0) { throw "git push 失败，请检查网络或 GitHub 登录状态" }

    Write-Host "`n发布成功！约 1-2 分钟后 https://hesychoss.com 会自动更新。" -ForegroundColor Green
}
catch {
    Write-Host "`n出错了：$($_.Exception.Message)" -ForegroundColor Red
}
finally {
    Write-Host ""
    Read-Host "按回车键关闭窗口" | Out-Null
}
