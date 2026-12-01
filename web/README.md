# 内战助手 · 网页版

把原来的 Electron 桌面版改成「浏览器访问 + 服务器存数据」的版本，功能保持一致，另加账号与权限。

## 一、启动

```bash
# 1. 安装依赖（只需要一次）
npm install

# 2. 构建前端（产物输出到 web/public）
npx vite build --outDir web/public   # 等价于 npm run web:build

# 3. 启动服务（默认 8080 端口）
npm run web
```

打开 http://服务器IP:8080 即可。

首次访问时账号库是空的：**第一个注册的账号自动成为管理员**（左下角「登录」弹窗里有注册入口）。之后要加管理员，在「管理员账号」页面新建即可。

想跳过注册直接指定初始管理员，首次启动时带上环境变量（只在账号库为空时生效）：

```bash
# Windows PowerShell
$env:ADMIN_USER="levi6y"; $env:ADMIN_PASS="你的密码"; node web/server.js

# Linux
ADMIN_USER=levi6y ADMIN_PASS='你的密码' node web/server.js
```

密码只存在 `web/data/users.json`（scrypt 加盐哈希），不要写进代码或仓库。

## 二、数据存哪

| 内容 | 位置 |
| --- | --- |
| 数据库 | `web/data/civilwar.db` |
| 账号 | `web/data/users.json`（scrypt 加盐哈希，不存明文） |
| 会话签名密钥 | `web/data/secret.key`（首次启动自动生成，删了所有人需要重新登录） |
| 上传的截图 | `web/data/uploads/` |
| 初始数据库 | `web/seed/civilwar.db`（随仓库附带，仅在 data 目录里没有库时复制过去） |

换成别的目录：`DATA_DIR=/var/lib/civilwar node web/server.js`

## 三、权限

只有两级权限：

| 角色 | 能做什么 |
| --- | --- |
| 游客（含所有非管理员，未登录即可浏览） | 查看对局列表、综合排行榜、选手详情；切换评分模型（只换打分口径重算，不改原始记录） |
| 管理员 | 全部功能：录入、编辑、删除对局，选手绑定，权重与调参，赛季/英雄字典，CSV 导出，数据体检，备份恢复，账号管理 |

账号只为管理员而存在，游客不需要注册。权限在服务端二次校验（不依赖前端藏按钮），直接调接口也会被 403 挡掉。

## 四、环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | 监听端口 |
| `DATA_DIR` | `web/data` | 数据目录 |
| `ALLOW_REGISTER` | 未设 | 设 `1` 才允许自助注册；否则只有第一个账号（管理员）能注册，其余由管理员创建 |
| `ADMIN_USER` / `ADMIN_PASS` | 未设 | 首次启动时若无账号，用它们直接创建管理员 |
| `OCR_PYTHON` | `python`（Linux 为 `python3`） | OCR 子进程用的解释器 |

## 五、截图识别（可选）

战绩截图 OCR 依赖 Python：

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r ocr/requirements.txt
```

不装也能用：手动录入、粘贴 AI 文字（`/api/parse/text` 是纯 JS 解析）都不受影响，只有「上传截图自动识别」会提示缺少 Python。

## 六、挂到公网

```bash
# 用 pm2 常驻
npm i -g pm2
pm2 start web/server.js --name civilwar
pm2 save
```

Nginx 反代示例：

```nginx
server {
  listen 80;
  server_name your.domain.com;
  client_max_body_size 32m;      # 截图上传
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

一定要上 HTTPS（Cookie 带了 HttpOnly + SameSite=Lax，明文传输时密码裸奔）。

### 没有公网 IP？用 Tailscale Funnel 拿固定域名

家里/公司宽带没有公网 IP，又不想每次换链接，可以用 Tailscale Funnel，地址形如 `https://<机器名>.<tailnet>.ts.net`，重启不变：

```powershell
winget install Tailscale.Tailscale
tailscale up --hostname civilwar        # 按提示在浏览器里授权
# 首次需要在后台开启 Funnel（命令会给出链接），然后：
tailscale funnel --bg 8080
tailscale funnel status                 # 确认映射生效
```

Funnel 只暴露 8080 一个端口，底层是 HTTPS，不需要备案和证书。当前部署就是这套：
`https://civilwar.tail75ab77.ts.net`

配套的三个计划任务（都在 SYSTEM 账户、开机自启）：

| 任务 | 作用 |
| --- | --- |
| `CivilWarStats-Server` | 用系统 Node 跑 `web/server.js`，监听 8080 |
| `CivilWarStats-Tunnel` | 早期的 Cloudflare 快速隧道，已停用，留作备用 |
| `CivilWarStats-Watchdog` | 每 2 分钟检查服务、Tailscale、Funnel 和公网可达性，异常自动拉起 |

看门狗脚本是 `web/watchdog.ps1`，日志在 `C:\ProgramData\civilwar\watchdog.log`。


## 七、和桌面版的关系

同一套评分引擎（`electron/metrics.js`、`electron/db.js`）被网页版直接复用，所以：

- 分数口径完全一致，桌面版的库可以直接放到 `web/seed/` 或 `web/data/` 里继续用；
- 网页版新增了 `users.json`、`uploads/`，**原始数据库结构没动**；
- 桌面版仍然可用：`npm run dist` 打包，`npm run dev` 调试。

