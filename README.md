# Hesychos · hesychoss.com

仿照 [amarantosy.com](https://amarantosy.com/) 的结构搭建的个人网站，用 [Zensical](https://zensical.org/)（兼容 MkDocs Material）生成静态页面。首页封面就是 `hesychos.html`（深色版）和 `hesychos (1).html`（浅色版）里的手绘小屋，会跟着网站的深浅模式切换。

## 目录结构

```
mkdocs.yml               站点配置（导航、主题、配色模式）
overrides/home.html      首页模板（封面小屋 + 敲门动画）
docs/index.md            首页介绍文字 & 副标题
docs/css/theme.css       全站配色（取自封面）
docs/css/home.css        封面样式与动画
docs/js/home.js          点击小屋重新播放敲门动画
docs/assets/logo.svg     页眉图标 / favicon
docs/notes|reading|essays|about/   各栏目内容
docs/CNAME               自定义域名 hesychoss.com
.github/workflows/deploy.yml       推送后自动部署到 GitHub Pages
```

## 本地预览

```powershell
pip install -r requirements.txt
python -m zensical serve      # 打开 http://127.0.0.1:8000
python -m zensical build      # 输出到 site/
```

## 写新文章

1. 在 `docs/notes/`（或其他栏目）里新建 `xxx.md`；
2. 在 `mkdocs.yml` 的 `nav` 里加一行，比如 `- 新笔记: notes/xxx.md`。

## 上线到 hesychoss.com

1. 在 GitHub 新建仓库，把本目录推送到 `main` 分支；
2. 仓库 **Settings → Pages → Source** 选 **GitHub Actions**；
3. 在域名服务商处添加 DNS 记录：
   - `A` 记录 `@` → `185.199.108.153`、`185.199.109.153`、`185.199.110.153`、`185.199.111.153`
   - `CNAME` 记录 `www` → `<你的用户名>.github.io`
4. 回到 **Settings → Pages**，Custom domain 填 `hesychoss.com`，等证书签发后勾选 **Enforce HTTPS**。
