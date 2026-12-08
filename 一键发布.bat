@echo off
chcp 65001 >nul
cd /d "%~dp0"

git remote get-url origin >nul 2>&1
if errorlevel 1 (
  echo 还没有绑定 GitHub 远程仓库（origin）。
  echo 等建好 GitHub 仓库后，先绑定一次远程地址即可使用一键发布。
  echo.
  pause
  exit /b 1
)

for /f %%i in ('git status --porcelain') do set HAS_CHANGES=1
if not defined HAS_CHANGES (
  echo 当前没有任何改动需要发布。
  echo.
  pause
  exit /b 0
)

echo 即将发布以下改动：
git status -s
echo.
set /p MSG=请输入本次更新说明（直接回车默认为 "update notes"）：
if "%MSG%"=="" set MSG=update notes

echo.
echo [1/3] 添加改动...
git add .
if errorlevel 1 (
  echo git add 失败。
  pause
  exit /b 1
)

echo [2/3] 提交本地记录...
git commit -m "%MSG%"
if errorlevel 1 (
  echo git commit 失败。
  pause
  exit /b 1
)

echo [3/3] 推送到 GitHub（将自动触发网站部署）...
git push -u origin main
if errorlevel 1 (
  echo.
  echo 推送失败，请检查网络或 GitHub 登录状态。
  pause
  exit /b 1
)

echo.
echo 发布成功！约 1-2 分钟后网站会自动更新。
pause
