# 内战助手 · 公网部署与 Nginx

## 目录约定

```text
/opt/civil-war/
├── web/server.js
├── web/public/          # vite build --outDir web/public 的产物
├── web/data/            # 现有生产数据：civilwar.db / users.json / secret.key / uploads/
├── electron/
├── ocr/
└── .venv/
```

## 1. 上传前先构建

本地项目根目录执行：

```bash
npm ci
npx vite build --outDir web/public
```

把项目上传到服务器（至少包含 `web/`、`electron/`、`ocr/`、`package.json`、`package-lock.json`；`web/public` 必须包含刚构建的产物）。不要上传旧的 `web/data` 备份文件。

## 2. 安装依赖和 OCR

```bash
cd /opt/civil-war
npm ci --omit=dev
python3 -m venv .venv
.venv/bin/pip install -r ocr/requirements.txt
```

OCR 模型文件按项目 README 放到 `ocr/models/`。

## 3. 迁移现有数据

把 Windows 上这四个东西放到 `/opt/civil-war/web/data/`：

- `civilwar.db`
- `users.json`
- `secret.key`
- `uploads/`（整个目录）

```bash
sudo mkdir -p /opt/civil-war/web/data
sudo chown -R civilwar:civilwar /opt/civil-war/web/data
```

## 4. 启动 Node

```bash
sudo cp deploy/civil-war.service.example /etc/systemd/system/civil-war.service
sudo systemctl daemon-reload
sudo systemctl enable --now civil-war
curl http://127.0.0.1:8080/api/health
```

## 5. 配置 Nginx

先用 HTTP 版验证：

```bash
sudo cp deploy/nginx-http.conf.example /etc/nginx/conf.d/civil-war.conf
sudo nginx -t
sudo systemctl reload nginx
```

浏览器访问 `http://服务器公网IP/`。能登录、能上传、能识别后，再加域名和 HTTPS：

```bash
sudo certbot --nginx -d stats.example.com
```

然后把 `deploy/nginx-https.conf.example` 里的域名、证书路径替换为自己的，启用 HTTPS 配置。

## 6. 关键点

- `client_max_body_size 32m` 必须不小于截图大小，否则大图会 413。
- `proxy_read_timeout 300s` 是给 OCR 留的时间；OCR 首次加载模型可能超过 60 秒。
- `proxy_request_buffering off` 让大图上传边收边转发，减少“卡在上传最后一段”的观感。
- 静态资源由 Nginx 直接发，`/assets/` 一年长缓存；`index.html` 不缓存，发版后能拿到新 hash。
- 数据目录只给 `civilwar` 用户读写，不要把 `web/data` 放进 Nginx root。
