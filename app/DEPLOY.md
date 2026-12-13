# IRIS Board — 上线部署指南

两种上线形态，按需求二选一（也可以都上）：

| 形态 | 能做什么 | 不能做什么 | 适合 |
|---|---|---|---|
| **A. 静态预览（GitHub Pages）** | 完整看板 UI、卡片、步骤、树、助手面板 | 新建工单 / 推进步骤 / 校验 / 对话（全部 501） | 演示、汇报、给同事看界面 |
| **B. 在线完整版（Fly / Render）** | 全部功能，含写入 + AI 助手 | — | 真实使用 |

> 静态页里**永远不会有 API key**。需要写入就必须跑后端（形态 B）。

---

## 为什么现在还没点"发布"

当前沙箱里 **没有任何 GitHub 凭据**：

```
$ gh auth status
You are not logged into any GitHub hosts.
$ ~/.workbuddy/mcp.json   →  github: "Bearer PASTE_GITHUB_PAT_HERE"   ← 占位符
$ curl api.github.com/user (匿名)  →  401
$ curl -X POST api.github.com/user/repos (匿名)  →  401
```

也就是说 **GitHub MCP 目前是"未认证"状态**，它连仓库列表都读不到，更不可能替你建仓库 + 开 Pages。
顺便排除了几条"匿名托管"的野路子：Netlify Drop API 401、Surge 需要登录、Neocities 有 hCaptcha 且 API 403。

另外你发来的 `https://musical-orbit-pgjqrqp95j4c76pg.github.dev/` 是 **GitHub Codespaces** 的地址：
它 302 跳到 `github.com/codespaces/...`，属于需要登录的私有开发环境，不是公开托管；它的端口转发域名
`*-8140.app.github.dev` 在未登录时一律 404。**所以那个链接不能当"线上网址"用。**

---

## 形态 A：发布静态预览到 GitHub Pages（2 分钟）

静态包已就绪：`static-preview/`（含 `.nojekyll`、`404.html`、`data/board.json`、`static-shim.js`）。

### A-1 拿到 token 后，一条命令搞定

```bash
export GH_TOKEN=ghp_你的token          # 需要 repo 权限；建 Pages 建议 classic token 勾 repo + workflow
cd /workspace/deliverables/gstack/iris-board-app

# 建仓库（public，Pages 免费版必须 public）
curl -s -X POST https://api.github.com/user/repos \
  -H "Authorization: Bearer $GH_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"iris-board","private":false,"description":"IRIS Board static preview"}'

# 推送 static-preview 作为仓库根
git subtree split --prefix=static-preview -b gh-pages-tmp
git push https://$GH_TOKEN@github.com/<你的用户名>/iris-board.git gh-pages-tmp:main
```

然后 **仓库 Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**。

线上地址：`https://<你的用户名>.github.io/iris-board/`

### A-2 或者用 gh CLI（更省事）

```bash
gh auth login                     # 浏览器授权一次即可
cd /workspace/deliverables/gstack/iris-board-app
gh repo create iris-board --public --source=. --push=false
cd static-preview && git init -q && git add -A \
  && git commit -qm "IRIS Board static preview" \
  && git branch -M main \
  && git remote add origin https://github.com/<你的用户名>/iris-board.git \
  && git push -u origin main
gh api -X POST repos/<你的用户名>/iris-board/pages -f 'source[branch]=main' -f 'source[path]=/'
```

### A-3 把 token 配进 MCP（之后就能让我直接发）

```bash
python3 ~/.workbuddy/mcp_set_token.py github ghp_你的token
python3 ~/.workbuddy/mcp_set_token.py --verify      # 返回 verified 才算成功
```

然后 **设置 → 连接器 → 信任 github → 重启会话**（工具发现只在会话初始化时跑）。
之后你说一句"发到 Pages"，我就能直接用 GitHub MCP 建仓库、推代码、开 Pages。

---

## 形态 B：在线完整版（Fly.io / Render，含写入 + 助手）

配置已备好并**实测通过**：

- `deploy/Dockerfile` — `python:3.11-slim`，`uvicorn server:app`，读 `$PORT`
- `deploy/fly.toml` — 含 `/health` 健康检查、自动休眠、`sin` 区域
- `deploy/render.yaml` — Render Blueprint，免费档，`OPENAI_API_KEY` 走 dashboard 不落库
- `.dockerignore` — 排除 `__pycache__`、`*.db`、`static-preview`、`dist`

本地已验证：`docker build` 成功 → 容器起来后 `GET /health` 返回
`{"status":"ok","db":"sqlite","chat":"not_configured"}`（无 key 时 chat 自动降级），`GET /` 返回 200。

### 部署命令

```bash
cd /workspace/deliverables/gstack/iris-board-app
fly launch --no-deploy --copy-config --name iris-board
fly secrets set OPENAI_API_KEY=sk-... IRIS_BOARD_ORIGINS=https://你的前端域名
fly deploy
fly open                            # → https://iris-board.fly.dev
```

### ⚠️ 上生产前必须改的两件事

1. **SQLite 会丢数据**。容器文件系统是临时的，重启即清空。真要用请挂载持久卷
   （Fly: `fly volumes create iris_data -s 1` + `[mounts] source="iris_data" destination="/data"`，
   并把数据库路径指到 `/data/iris.db`），或换 Postgres。
2. **`IRIS_BOARD_ORIGINS` 别留 `*`**。现在 CORS 默认全开，配合 `/api/chat` 代理等于把
   你的 LLM 额度公开给任何网页调用。上线时锁死到具体域名。

---

## 文件清单

```
iris-board-app/
├── server.py                  FastAPI 后端（状态机 + LLM 代理）
├── web/                       源前端
├── runtime_src/               打包的 controller / database / model
├── static-preview/            ← 形态 A，可直接推 GitHub Pages
│   ├── index.html  styles.css  app.js
│   ├── static-shim.js         拦截 fetch，写入/对话返回 501 而非报错
│   ├── data/board.json        看板快照（含 5 张示例卡）
│   ├── 404.html  .nojekyll
│   └── README.md
├── deploy/                    ← 形态 B
│   ├── Dockerfile  fly.toml  render.yaml
├── dist/
│   ├── iris-board-app.tar.gz  整个项目（703K）
│   └── iris-board-repo.bundle 完整 git 历史（327K，可 git clone 出来）
└── .dockerignore
```

`dist/` 里两个包是给**你本地拉取**用的：

```bash
git clone iris-board-repo.bundle iris-board     # 带完整历史
tar xzf iris-board-app.tar.gz -C iris-board-new # 不带 .git
```

---

## 快照数据怎么更新

静态页的数据是导出的快照，不是实时。更新方式见 `static-preview/README.md` 里的脚本，
跑完 `git commit && git push` 即可，Pages 会自动重新部署。

要"实时看板"只有一条路：部署形态 B。
