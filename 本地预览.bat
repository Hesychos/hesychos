@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo [1/3] 正在构建网站...
python -m zensical build -f mkdocs.yml
if errorlevel 1 (
  echo.
  echo 构建失败，请检查上方报错信息。
  pause
  exit /b 1
)

echo [2/3] 正在生成词云并加密 Self-talking...
python scripts/encrypt_site.py
if errorlevel 1 (
  echo.
  echo 词云/加密步骤失败，请检查上方报错信息。
  pause
  exit /b 1
)

echo [3/3] 启动本地预览服务：http://127.0.0.1:8001/
echo （关闭本窗口即可停止预览）
echo.
start "" http://127.0.0.1:8001/
python scripts/serve.py
pause
