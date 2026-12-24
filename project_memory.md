# 内战助手 · 项目长期记忆（project_memory.md）

> 本文件是本项目最高优先级的长期记忆，优先级高于临时想法。
> **长期规则**：
> 1. 收到本项目任何新需求，第一件事先读本文件，严格遵守【硬性约束（最高优先级）】。
> 2. 需求与这里的约定冲突时，必须先说明冲突点和风险，确认后再行动，禁止悄悄推翻之前的约定。
> 3. 每次完成本项目的维护 / 修改 / bug 修复后：产生了新约定、变更了旧规则或发现了新坑 → 更新本文件；没有新增重要约定则不改。
> 4. 只保留稳定有效的信息；废弃、被推翻的旧方案标注【已作废】但不要删除，避免再次复用。
>
> 最近整理：2026-12-24（代码基线：main @ deefbb1 + OCR 每队 5 人上限修复）

---

## 【项目总览】

**项目用途**
给固定车队 / 朋友用的《英雄联盟》内战战绩统计系统：把每局结算截图丢进去（OCR）或粘贴 AI 识别文字 / 手工录入，自动存十人数据，按位置算出可比的综合评分，长期积累成排行榜。网页版跑在服务器上，队友打开浏览器即可看，不需要各自装东西。

**基本信息**
- 版本：`package.json` = `2.1.0`，作者 `levi6yy`；仓库 `https://github.com/levi6yy/lol-civil-war-stats`，分支 `main`。
- 生产目录：`D:\lol-civil-war-stats`（Windows，DESKTOP-7GPQ9TA）。
- 公网入口：`https://civilwar-pc.tail75ab77.ts.net/`（Tailscale Funnel → `http://127.0.0.1:8080`）。
- 项目记忆文件：仓库根目录 `project_memory.md`（本文件）。

**整体架构与技术栈**

| 层 | 说明 |
| --- | --- |
| 前端 | Vue 3 + Vite 5 + Element Plus，源码 `src/`，构建产物 `web/public/`（已 gitignore）。单页应用，菜单页：对局录入 `import`、对局列表 `matches`、综合排行榜 `ranking`、选手详情 `players`、选手绑定 `persons`、数据管理 `data`（仅总管理员）、用户管理 `users`（仅总管理员/网页版） |
| 前端适配 | `src/api.js` 双端适配：桌面 Electron 走 IPC，网页走 `POST/GET /api/db/<action>`；`src/scoring.js` 只是 3.0 的展示镜像（维度/指标名、默认权重、评级换算），不负责算分 |
| 后端 | Node 18+ 原生 `http`：`web/server.js` 负责静态托管、`/api/*` 路由、鉴权、权限、OCR 队列、备份恢复；直接 `require('../electron/db')`。`electron/` 是历史命名，实际是纯 Node 模块，页面分数就是服务端算的那份 |
| 数据库 | `sql.js`（SQLite WASM，纯 JS 无原生依赖）；数据库整体加载进内存，单文件 `web/data/civilwar.db`；写操作后 `save()`（导出全库 → 写 `.tmp` → `rename` 原子替换）；无数据库服务 |
| 评分引擎 | `electron/metrics.js`：默认模型 3.0（`default` / `v3j`）与优化模型 4.0（`optimized` / `v4a`）各自独立实现、同库双列并存；`electron/db.js` 负责标定、重算、落库 |
| 识别 / 解析 | OCR 为可选 Python 子进程：`ocr/ocr_main.py`（PP-OCRv5 ONNX 模型，本地运行、不发网络请求）+ `ocr/avatar_match.py`（英雄头像匹配，头像库 `英雄头像/` 173 张 PNG）；`electron/parser.js` 解析结算截图结构化行，`electron/text-parser.js` 宽容解析粘贴文字（不依赖 Python） |
| 账号与权限 | `web/auth.js`（`users.json` + scrypt 加盐哈希 + HMAC-SHA256 签名 HttpOnly Cookie `cw_session`，30 天，密钥 `web/data/secret.key`）；权限表 `web/permissions.js`（guest / admin / super_admin 三级） |
| 备份 | `web/backup.js`：完整备份 `.tar.gz`（数据库 + `users.json` + `secret.key` + `uploads/` + `shots/` + `data-shots/` + `manifest.json`），仅总管理员可操作 |

**核心文件地图**

| 文件 | 作用 / 边界 |
| --- | --- |
| `web/server.js` | HTTP 服务、路由、权限校验（`perms.known/allow` + `seasonTargetsOf`）、读缓存 `dbCache`、OCR 队列与上传、`/api/admin/*` 备份/账号接口、静态资源托管 |
| `web/permissions.js` | 动作 → 最低角色表；`SEASON_ACTIONS` 定义需要赛季白名单校验的写操作；未登记动作 `can()` 默认按 `super_admin` 处理 |
| `web/auth.js` | 账号 CRUD、scrypt/verify、`ensureSingleSuper` 保证总管理员唯一、赛季权限数组 `seasons`、Cookie 签发/解析 |
| `web/backup.js` | `createFullBackup` / `restoreFullBackup`、tar 白名单 `safeEntry`、恢复前自动备份、目录替换回滚 |
| `electron/db.js` | 全部 SQL 与业务：建表/迁移 `ensureColumns`、`saveMatch`、`saveMatchEdit`、`updateMatch`、`deleteMatch`、统计查询 `ranking`/`playerDetail`/`listMatches`、双模型 `recalcOne`/`recalcPass`/`recalibrate`/`recalibrateV4`/`setScoringModel`、`replaceDbFromBuffer` |
| `electron/metrics.js` | 3.0 与 4.0 两套评分引擎、模型注册表 `MODELS`、标定生成 `buildCalibration`/`buildV4Calibration`、标签/评级 |
| `electron/main.js` / `preload.js` | Electron 桌面壳（IPC 白名单：app/ocr/parse/avatar/db 等）；网页版不走它，但改 `db.js` 会同时影响桌面版 |
| `src/views/*.vue` | 各页面：`ImportView` 录入、`MatchesView` 对局列表/详情/编辑、`RankingView` 排行榜、`PlayersView` 选手、`PersonsView` 选手绑定、`DataView` 数据管理（评分模型/权重/调参/标定/赛季/英雄/体检/备份）、`UsersView` 用户管理 |
| `start-web.ps1` | 生产守护启动脚本（见下） |
| `评分细则.txt` | 3.0 完整公式、逐位置阈值表、标定细节与可调参数；**目前只覆盖 3.0**，4.0 以 `electron/metrics.js` 为准 |
| `README.md` / `web/README.md` / `deploy/README.md` | 面向使用与部署的说明；部分章节偏旧（仍按两级权限/只有 3.0 描述），冲突时以代码与本文件为准 |

**数据模型要点（`web/data/civilwar.db`）**

- `matches`：`match_id`、`match_time`、`duration`、`team_red_kills`（败方总击杀）、`team_blue_kills`（胜方总击杀）、`screenshot_base_path`、`screenshot_advanced_path`、`season`（默认 `default`）、`create_time`、`notes`。
- 队伍约定：`is_win = 1` 记作 `blue`（胜方），`is_win = 0` 记作 `red`（败方）；`red/blue` 实际是「败方 / 胜方」。
- `players`：游戏账号表，主键 `player_id`（含 `#尾号` 原样存储，展示时 `displayOf()` 去掉 `#尾号`）、`display_name`、`tag`、`create_time`、`last_seen`、`person_id`（绑定到 `persons`）。
- `persons`：选手（人），`person_id` 自增、`person_name` 唯一、`note`。一个账号只能属于一个人；一个人可绑多个账号；所有统计按「人」聚合。
- `match_details`：一局每名选手一行（通常 10 行）。原始字段：`player_id`、`champion_name`、`position`、`is_win`、`is_mvp`、`kills/deaths/assists/gold/damage/damage_taken/team_participation/ward_placed`；3.0 派生列（`damage_ratio`、`tank_ratio`、`damage_conversion`、`tank_conversion`、`kda_factor`、`gold_ratio`、`damage_per_min`、`gold_per_min`、`damage_tank_ratio`、`economy_rate`、`kill_participation`、`death_cost`、`ward_per_min`、`vision_gold`、`assist_ratio`）；公共评分列（`comprehensive_score`、`match_rank`、`score_detail`、`tags`、`score`）；两套模型独立列（`score_default/rank_default/detail_default/tags_default`、`score_optimized/rank_optimized/detail_optimized/tags_optimized`）。
- 无 `(match_id, player_id)` 唯一索引：同局重复账号靠应用层校验（目前生产库无重复）。
- `champions`（`champion_name` 唯一、`alias` 别名）、`seasons`（`name` 唯一）、`settings`（`key`/`value`，value 为 JSON 文本）。
- 关键 `settings` 键：`weights`（`version: 3` 的 3.0 权重配置）、`scoring_calib` + `scoring_version`（3.0 阈值表/版本 `v3j`）、`pos_calib`（3.0 位置系数 `k/mean/sd/targetByPos/pos_keep/win_delta`）、`scoring_calib_optimized` + `scoring_version_optimized`（4.0 阈值表/版本 `v4a`）、`pos_calib_optimized`（4.0 位置校准）、`scoring_model`（未带 model 参数时的默认模型）、`scoring_tuning`（`posKeep`/`winMod`，**两个模型共用**）、`ranking_min_games`（排行榜默认最少场次，未设置按 6）。
- 数据目录 `web/data/`：`civilwar.db`、`users.json`、`secret.key`、`uploads/`、`thumbs/`，以及历史恢复备份 `civilwar-before-restore-*.tar.gz/.db`。初始库 `web/seed/civilwar.db`（29 局 / 290 明细 / 37 选手示例数据）只在 data 目录没有库时复制。
- 生产数据规模（2026-12-24 检查）：88 局 / 880 条明细 / 96 账号 / 68 选手；实际数据以用户自行恢复的备份为准。

**构建 / 启动 / 部署方式**

```powershell
# 构建前端（产物进 web/public，必须执行才能让前端改动上线）
Set-Location D:\lol-civil-war-stats
& 'C:\Program Files\nodejs\npm.cmd' exec -- vite build --outDir web/public

# 仅启动服务（已有构建产物）
node web/server.js

# 开发模式
npm run web:dev    # Vite 5173 + API 8080
```

- **环境变量**：`PORT`（默认 8080）、`DATA_DIR`（默认 `web/data`）、`ALLOW_REGISTER`（设 `1` 才允许自助注册）、`ADMIN_USER`/`ADMIN_PASS`（首次启动账号库为空时创建总管理员）、`OCR_PYTHON`（默认 `python` / Linux `python3`）、`LOGIN_MAX_FAILS`（5）、`LOGIN_WINDOW_MS`（10 分钟）、`DB_CACHE_TTL`（15000 ms）、`APP_VERSION`。
- **当前生产部署（Windows）**：
  - `start-web.ps1`：设置 `PORT=8080`、`OCR_PYTHON=C:\Program Files\lol-civil-war-stats\resources\python\python.exe`，`while($true)` 循环执行 `C:\Program Files\nodejs\node.exe web/server.js`，退出后等 5 秒自动重启；日志写 `logs/service.log`、`logs/server.log`、`logs/server.err.log`。
  - 计划任务 `CivilWarStats-Server`：`SYSTEM` 账户、开机启动，执行 `start-web.ps1`。
  - 公网：Tailscale 节点 `civilwar-pc`（`100.112.196.1`），Tailscale Funnel 固定映射 `https://civilwar-pc.tail75ab77.ts.net` → `http://127.0.0.1:8080`（`tailscale funnel status` 查看；`tailscale.exe` 在 `C:\Program Files\Tailscale\`）。
  - 客户端浏览器访问公网地址；备用私有地址 `http://100.112.196.1:8080/`。
- **改代码后的生效流程**：前端改 → `vite build --outDir web/public`；后端（`electron/db.js`、`web/server.js`、`web/permissions.js` 等）改 → 重启 node 进程（结束 8080 监听进程，`start-web.ps1` 约 5 秒后自动拉起）；只构建不重启不会加载新后端。
- **测试方式**：不要直接在生产库上做写测试。复制 `web/data/civilwar.db` 到临时目录，用系统 Node 写脚本 `require('D:/lol-civil-war-stats/electron/db.js')` 并 `await db.init(tmpDir)` 直接调用函数（sql.js 自动从项目 node_modules 加载），验证后删临时目录。

---

## 【硬性约束（最高优先级）】

> 以下为不可擅自改动的逻辑、字段、模型、权限与约定。需求与这里冲突时，先说明冲突和风险，得到确认后再改。

### 1. 原始数据与数据库
- **原始基础数据只读**：击杀/死亡/助攻/经济/英雄伤害/承受伤害/参团率/插眼/时长/胜负/位置/英雄/原始 `is_mvp` 一旦入库，任何评分模型、标定、重算、切换模型都只能改派生列与评分列，不能改写原始数据。
- **只增列不破库**：结构变更走 `ensureColumns()` 的 `ALTER TABLE ADD COLUMN`（或 `CREATE TABLE IF NOT EXISTS`）；旧库、旧备份恢复后必须能自动补齐。禁止删改既有列名/语义。
- **写库必须落盘**：所有写操作结束调用 `save()`；事务用 `db.run('BEGIN')` + `COMMIT`，异常 `ROLLBACK` 后再抛出。`closeDb()` 故意不落盘（避免内存旧副本覆盖文件），不要“顺手修复”。
- **字段命名固定**：`player_id`、`person_id`、`person_name`、`team_participation`、`ward_placed`、`match_time`、`team_red_kills`、`team_blue_kills`、`comprehensive_score`、`score_default`/`score_optimized` 等前端/数据库/接口共用，不得重命名。前端/OCR 的字段别名适配在 `saveMatch` 内完成（`participation` ↔ `team_participation`，`ward` ↔ `ward_placed`）。
- **数据有效性口径**：经济有效范围 `2000 ≤ gold ≤ 60000`（3.0）；4.0 另有分钟上限（经济 150~900/min、伤害 30~3500/min、承伤 80~3500/min），并按队伍口径剔除无效值（3.0 仅打「经济数据待核对」标签，依赖经济指标按缺失处理；4.0 置 `gold_suspect`/`data_check` 且对应指标为 null）。超出范围不能当有效值静默参与计算。
- **数据体检不返回内部路径**：`dbStats()` 只返回 `{ size }`；`/api/config` 不返回服务器绝对路径/数据目录。不要恢复返回路径的字段。

### 2. 双评分模型（3.0 / 4.0）并存
- **两套分数必须同时在库**：每个访客可在页面选 3.0 / 4.0，互不覆盖。`default` → 3.0，`optimized` → 4.0；`modelSuffix()` 决定列后缀。任何新增/编辑/删除/换赛季后的重算必须同时刷新两套：`recalcOne` / `recalcPass`（默认 dual）/ `recalcModelColumns` / `recalculate`。只刷新一套视为 bug。
- **公共列由当前主模型写**：`writeDetailScores(..., legacy=true)` 同时刷新派生指标列和公共评分列（`comprehensive_score`/`match_rank`/`score_detail`/`tags`），供搜索、概览、兼容使用；`legacy=false` 只写某一模型自己的 `score_*` 列。不要手工改其中一套的列映射。
- **读分数统一走 `modelSql(model)`**：`COALESCE(d.score_<suffix>, d.comprehensive_score)`（rank/detail/tags 同理）。所有统计查询（`ranking`、`playerDetail`、`buildGroupQuery`、`attachV4Stats`）必须支持 `model` 参数；请求未带 model 用 `resolveModel()` 回退 `settings.scoring_model`（再回退 `'default'`）。新增查询必须沿用这一回退规则。
- **标定存储必须隔离**：3.0 用 `scoring_calib`/`scoring_version`/`pos_calib`，4.0 用 `scoring_calib_optimized`/`scoring_version_optimized`/`pos_calib_optimized`（`calibKeysOf`）。切模型时 `activateModelRuntime` 同时切换 calib、`POS_K`、`CURRENT_POS_KEEP`、胜负系数，重算另一套前后必须 `runtimeSnapshot`/`restoreRuntime` 恢复运行时状态。
- **启动自动校验**：`init()` 里 `ensureScoringReady()`：`weights.version !== 3`、或当前模型版本号不等于 `v3j`/`v4a`、或标定/位置系数缺失、或调参不一致（`tuningStale`，含 `model` 标记匹配）→ 自动整库重新标定并写版本。
- **模型注册表**：`MODELS` 中 `default`（3.0，使用默认 compute）与 `optimized`（4.0，`compute: computeV4MatchMetrics`）。新增模型要在 `MODELS` 注册并补对应列/标定键/查询参数，不能覆盖旧模型。

### 3. 评分 3.0（default / v3j）不可擅改的规则与常量
- 完整公式/14 项指标/逐位置阈值/子权重/可调范围见根目录 `评分细则.txt`（权威文档）；实现见 `electron/metrics.js` + `electron/db.js`，两边必须一致。
- 三处相对 2.0 的核心口径（不能改回）：① 承伤改用「承伤占比 − 经济占比（百分点）」；② 阈值用本库温和标定 affine（占位 P82/P60/P40/P18 仿射 + 向文档线×0.85 靠 45%），样本<8 回落文档线×0.85；③ 位置标准化 `final = raw + 1 × [target(pos) + (raw − mean(pos)) × k(pos) − raw]`，`k = 1.6 ÷ 本位置标准差` 限制在 `0.65~1.0`（只压不放；样本<10 或标准差≤0.05 时 k=1），`target` 基准 `7.35`，`posKeep` 默认 0.3 保留旧版位置差距（锚点 上单 7.67 / 打野 6.23 / 中单 7.81 / ADC 6.98 / 辅助 8.13）。
- 不可在界面改、改代码前必须确认的常量：`SCORING_VERSION='v3j'`、`CALIB_TARGET=7.35`、`CALIB_TARGET_SD=1.6`、`CALIB_STRENGTH=1`、`CALIB_K_MIN=0.65`、`CALIB_K_MAX=1.0`、`CALIB_METHOD='affine'`、`CALIB_SHRINK=0.45`、`DEFAULT_SCALE=0.85`、每位置/指标最小样本 8、快照容差 0.35、时长阈值 `<25 分钟 ×0.95` / `>40 分钟 ×1.05`、英雄定位微调 坦克承伤子权重×1.05/输出×0.95、刺客反之、`WIN_DELTA=0.08`（3.0 代码 clamp 上限 0.3）。
- 特殊方向/缺失规则：`死亡代价` 正向计分（越高越好）；`辅助的分钟经济` 反向指标；除它外均越高越好；单指标缺失不计入分母；某维度有效子权重覆盖度 `<50%` → 该维度按 **5 分（中性）**处理；未分路无专属阈值用五个位置算术平均。
- 可经界面调（总管理员）：四维权重、各维度子权重（保存自动归一化并重标定）、位置差保留比例 `posKeep`（0~100%，步长 5%）、胜负系数 `winMod`（界面滑杆 0~15%，步长 1%；默认 8%，「恢复默认」为 30% / ±8%）。4.0 下界面隐藏 posKeep 与权重，只显示并允许调整胜负系数（默认 ±4%）。
- 评级阈值两模型统一：S ≥ 8.5（统治级）、A ≥ 7.0（优秀）、B ≥ 5.0（合格）、C ≥ 3.0（不佳）、D < 3.0（失常），无数据 `—`。3.0 标签最多 5 个；4.0 标签最多 4 个。

### 4. 优化模型 4.0（optimized / v4a）不可擅改的规则与常量
- 与 3.0 **完全独立实现**（`computeV4MatchMetrics`），共用基础数据与库结构；9 项指标、五维权重：输出线（伤害占比 60 / 伤转率 40）、承伤线（承伤占比 100）、作战线（参团率 35 / 标准 KDA 30 / 死亡占比 35）、视野线（分钟插眼 100）、对位线（对位经济差 60 / 对位伤害差 40）。
- 五维位置权重 `V4_DIM_WEIGHTS`（常量，界面 3.0 权重不影响它）：上单 25/15/35/5/20、打野 25/15/40/10/10、中单 35/5/35/5/20、ADC 35/0/40/5/20、辅助 10/10/45/30/5、未分路 30/10/45/15/0（output/tank/combat/vision/lane）。
- 英雄定位权重挪动：坦克 `output −10 → tank +10`（最多移 10）；刺客 `tank −10 → output +10`；改后五维权重和不变。
- 缺失维度规则（与 3.0 不同，勿混）：维度权重为 0，或有效子权重 `<50%` → 该维度 `missing` 不计入加权；其余维度按有效权重重新归一；全部维度缺失才为 null。
- 对位线计算条件：位置不是「未分路」、己方该位置恰好 1 人、对方该位置恰好 1 人、双方经济/伤害均有效；`lane_gold_diff = (己方经济/(己方+对方))×100 − 50`，伤害差同理。标定时对位线强制对称：外线 `±(S 与 |C| 均值)`，内线 `±(A 与 |B| 均值)`。
- 4.0 不再计算的 3.0 旧指标列必须显式置 `null`（`tank_conversion`、`gold_ratio`、`damage_per_min`、`gold_per_min`、`damage_tank_ratio`、`economy_rate`、`kill_participation`、`death_cost`、`vision_gold`、`assist_ratio`）——否则 sql.js 绑定 `undefined` 会报错（历史 bug 0d5756a）。
- 4.0 标定：分位点 `[P82, P60, P40, P18]`（死亡占比反向），按 `w = n ÷ (n + 20)` 在默认线与观测分位之间混合；每位置/指标有效样本 `<8` 沿用默认线；标定后对位线对称化；默认阈值表 `V4_THRESHOLDS` 属常量，改动需确认。
- 4.0 常量：`V4_VERSION='v4a'`、`V4_TARGET=6.5`、`V4_TARGET_SD=1.5`、`V4_K_MIN=0.65`、`V4_K_MAX=1.0`、`V4_BLEND_N=20`、`V4_MIN_SAMPLES=8`、位置差保留固定 0（`posKeep=0`）；`win_delta` 在 4.0 标定时 clamp 到 `0~0.15`，默认 `0.04`；位置系数 `k = 1.5 ÷ 本位置标准差`（样本≥10 且标准差>0.05，否则 k=1）。
- 排名与 MVP：本局排名按未截断的 `score_u` 排序（降序），展示分 `final = clamp(round(standard, 1), 0, 10)`；胜负方各一个 MVP 写进 4.0 的 `score_detail.mvp/mvp_side`（不改原始 `is_mvp`）。
- 已知边界：4.0 标定会写 `settings.scoring_tuning = { posKeep: 0, winMod }`（与 3.0 共用调参键），切回 3.0 时胜负系数会沿用最近一次保存的值（见【待跟踪事项】）。

### 5. 账号 / 选手（人）绑定 / 对局写入规则
- **统计按人聚合**：`players` 是游戏账号，`persons` 是人；一个账号只能绑一个人，一个人可以绑多个账号（`players.person_id`）。展示名优先 `person_name` → `displayOf(display_name)`（去掉 `#尾号`）→ `player_id`；不要修改 `player_id` 原样存储 `#尾号` 的约定。
- **新对局 `saveMatch`**：
  - 重复检测：`match_time + duration + team_red_kills + team_blue_kills` 完全相同 → 返回 `{ duplicate: true, match_id }`，除非传 `force`。
  - 账号解析 `resolvePlayerId`：先精确匹配 `players.player_id`；再同 `tag` 且 `similarity ≥ 0.6` 视为同一账号（OCR 错字容错，返回 `player_matches`）；否则用输入 ID 新建 `players`（`display_name`/`tag`/`last_seen`）。
  - `person_name` 非空 → `ensurePersonByName()` 自动建人并绑定该账号。
  - 插入明细后必须 `recalcOne(matchId)` 再提交。
- **编辑对局 `saveMatchEdit`（2026-12-24 新约定）**：
  - 只更新本局既有明细行：不增不删（保留截图路径），可改 `match_time/duration/season/notes` 与明细 `player_id`、`champion_name`、`position`、`is_win`、`is_mvp`、`kills/deaths/assists/gold/damage/damage_taken/team_participation/ward_placed`。
  - **改 ID**：`player_id` 去空格后不能为空；同局内最终 `player_id` 不得重复（含未提交行）；新 ID 不存在时自动 `INSERT INTO players(player_id, display_name=pid, tag='')`，存在则只更新 `last_seen`；改 ID 后如果旧 ID 在全库已无任何 `match_details`，自动 `DELETE FROM players WHERE player_id=旧ID`，仍被其他对局使用则保留。
  - **改绑定**：`person_name` 非空 → `ensurePersonByName` 后 `UPDATE players SET person_id`（账号级全局绑定，影响该账号所有对局）；显式传空且（ID 未变或原本有绑定）→ `person_id=NULL` 解绑；**payload 未带 `person_name` 字段时保持原绑定不动**（向后兼容旧调用）。
  - 保存后按明细同步 `team_red_kills = SUM(is_win=0 的 kills)`、`team_blue_kills = SUM(is_win=1 的 kills)`；必须 `recalcOne`（两套模型）；全程事务，失败 `ROLLBACK` 并抛错。
  - 前端弹窗：仅保存成功才关闭（失败保留弹窗并提示错误）；前端做空 ID 与同局重复 ID 校验，后端再做一遍。
- **`updateMatch`** 是重建明细的旧接口（先删后插再 `recalcOne`），编辑页走 `saveMatchEdit`；改它时注意不要破坏双模型重算。
- **删除/赛季**：`deleteMatch` 删对局与明细，**不清 `players`**（账号保留，选手绑定页可清理）；`deleteSeason` 把该赛季对局迁移到剩余第一个赛季，一个都不剩则自动建「未分季」，然后删赛季；`updateMatchSeason` 只改 `matches.season` 并自动登记 `seasons`，**不触发重算**；`addSeason` 普通管理员新建成功即自动获得该赛季权限，授权失败回滚空赛季。

### 6. 权限与安全（服务端强制）
- 角色等级：`guest(0)` / `admin(1)` / `super_admin(2)`。**未在 `ACTION_ROLE` 登记的动作，`perms.can()` 一律按 `super_admin` 拒绝给其他角色**（宁可挡住）。
- 新增 `/api/db/<action>` 必须同步：
  1. 在 `web/permissions.js` 对应列表登记（游客只读 + `setScoringModel` → `GUEST_ACTIONS`；普通管理员 → `ADMIN_ACTIONS`；仅总管理员 → `SUPER_ACTIONS`）；
  2. 若按赛季管理：加入 `SEASON_ACTIONS`，并在 `web/server.js` 的 `seasonTargetsOf()` 写清涉及哪些赛季（`saveMatch` → 目标赛季；`saveMatchEdit`/`updateMatchSeason` → **旧赛季 + 目标赛季**；`deleteMatch` → 原赛季）；
  3. 写操作加入 `web/server.js` 的 `DB_WRITE_ACTIONS`（清缓存）；想缓存的重读操作才加入 `DB_CACHE_ACTIONS`（目前仅 `overview`/`ranking`/`playerDetail`，TTL 15s）。
- 权限矩阵：
  - 游客（未登录或 guest）：只读查询（`overview`/`dbStats`/`listMatches`/`getMatch`/`ranking`/`playerDetail`/`listPlayers`/`listPersons`/`listAccounts`/`listChampions`/`listSeasons`/`championSuggestions`/`scoringInfo`/`getSettings`）+ `setScoringModel`；可切换评分模型。
  - 普通管理员（`admin`）：被授权赛季（`user.seasons` 数组，默认 `default`）可 `saveMatch`/`saveMatchEdit`/`deleteMatch`/`updateMatchSeason`；可 `addSeason`（新建后自动获权）；可做选手绑定（`createPerson`/`renamePerson`/`deletePerson`/`bindAccounts`/`unbindAccounts`）、`previewMetrics`/`dataAudit`/`exportDetails`；不能删除赛季、不能分配权限/管账号。
  - 总管理员（`super_admin`）：全部赛季全部功能，含 `saveSettings`/`recalibrate`/`recalcAll`/英雄字典（`addChampion`/`updateChampion`/`deleteChampion`）/`deleteSeason`、`/api/admin/*`（账号 CRUD、权限、重置密码、完整备份/恢复）。
- 总管理员唯一且不可变：`auth.js` 的 `ensureSingleSuper()` 每次初始化规范化（多个 super 时优先保留用户名 `levi6y`，否则保留第一个；没有 super 时优先把 `levi6y` 的 admin 提升，否则提升第一个 admin）；`createUser` 已有 super 时不允许再创建 super；`setPermissions` 禁止降级 super；`removeUser` 禁止删除 super；`server.js` 禁止删除自己。
- 权限改动写 `users.json` 的 `seasons` 数组，不建数据库表；`userFromRequest` 每次请求实时读用户列表，权限变更下一次请求生效，无需重登。
- 登录限流：同一 IP + 用户名 10 分钟内失败 5 次（`LOGIN_MAX_FAILS`/`LOGIN_WINDOW_MS` 可调）；`clientIp` 取 `x-forwarded-for` 第一段。自助注册默认关闭（`ALLOW_REGISTER=1` 才开放，注册即 guest）；第一个注册账号在无任何账号时成为总管理员（`handleAuth` 逻辑，改时保留）。
- 敏感数据：`web/data/`（数据库、`users.json`、`secret.key`、上传截图、备份）**绝不进 Git、不对外暴露**；密码只存 scrypt 加盐哈希，不存明文；备份包含密码哈希和会话密钥，提醒用户妥善保管。
- 接口权限：`/api/upload`、`/api/ocr*`、`/api/parse/*`、`/api/avatars` 需要 `allow('saveMatch')`（普通管理员即可）；`/api/image/*`、`/api/shot/*`、缩略图需要登录（`requireLogin`）；`/api/admin/*` 必须 `ctx.isSuper`；`/api/db/*` 统一先 `perms.known` 再 `perms.allow` 再赛季校验。不要依赖前端隐藏按钮做权限。
- 备份/恢复：`createFullBackup` 先 `db.save()`，收集 db/users/secret/uploads/shots/data-shots + manifest；`restoreFullBackup` 校验 SQLite 文件头（`SQLite format 3`）、`users.json` 合法且非空，恢复前自动生成 `civilwar-before-restore-<stamp>.tar.gz`，恢复后 `db.replaceDbFromBuffer` + `auth.reload()`，需重新登录；tar 解压只允许白名单顶层名，拒绝 `..`、绝对路径、符号链接/硬链接；兼容旧单库 `.db` 上传（自动留 `civilwar-before-restore-<ts>.db` 后 `replaceDbFromBuffer`）。`replaceDbFromBuffer` 后必须重新 `ensureScoringReady()`。
- 静态资源缓存：`/assets/*` → `public, max-age=31536000, immutable`；`index.html` 与其他 → `no-cache`；SPA 未命中回退 `index.html`；文件路径必须校验在 `PUBLIC_DIR` 内防目录穿越。`/api/*` JSON 全部 `Cache-Control: no-store`。
- 请求体：普通请求上限 32MB；`/api/admin/restore` 上限 512MB；截图上传若走 Nginx 需 `client_max_body_size 32m`。

### 7. 前端与界面约定
- **分数/排名/标签全部以服务端为准**：`src/scoring.js` 仅 UI 展示镜像（3.0 默认权重、`GRADES` 评级换算、指标名），前端不要自行重算评分或改写口径；两份默认值必须与后端保持一致，改后端默认权重时同步改它。
- 双模型切换在排行榜页/选手详情页（`RankingView`/`PlayersView` 的模型单选），查询带 `model`；`DataView` 切换模型走 `setScoringModel`（游客也可调），优化模型 4.0 下隐藏 3.0 权重面板并显示说明；3.0 权重/调参保存后自动重新标定并重算，操作期间不要重复点击/刷新。
- 长任务（备份、恢复、重新标定、重算）统一进度遮罩并提示“不要关闭页面”；恢复完成后需重新登录并刷新；备份下载支持取消并清理服务端临时文件。
- 对局编辑弹窗（`MatchesView.vue`）列：选手 ID（`el-input`）+ 选手（可选）（`el-select filterable clearable allow-create default-first-option`，选项来自 `db('listPersons')`）；底部提示文案不要删回「选手绑定与截图都保留」；保存失败弹窗不关闭。
- 公共页缓存：`App.vue` 用 `<keep-alive :include="['DataView','MatchesView','RankingView','PlayersView']">` 保留筛选和滚动位置；数据变化通过 `changed` 事件刷新计数/页面，新增页面或修改刷新逻辑时注意 `onActivated`。
- 移动端适配：`isMobile`（`useMobile.js`）影响抽屉/弹窗宽度与表格展示；改动表格列时兼顾手机端。
- 页面菜单可见性：总管理员专属 `data`/`users`，管理员可见 `import`/`persons`，游客可见 `matches`/`ranking`/`players`；这只影响入口，真正权限在服务端。

### 8. 部署 / 运维约束
- 生产环境 Windows：项目 `D:\lol-civil-war-stats`；Node `C:\Program Files\nodejs\node.exe`；Python OCR 运行时 `C:\Program Files\lol-civil-war-stats\resources\python\python.exe`；服务经计划任务 `CivilWarStats-Server`（SYSTEM，开机启动）→ `start-web.ps1` 守护。
- **重启后端**：结束占用 8080 的 `node.exe`，`start-web.ps1` 约 5 秒内自动拉起。SYSTEM 进程需要管理员权限；当前维护终端默认非提权，`Stop-Process` 会静默失败，需用 `Start-Process ... -Verb RunAs` 提权（UAC）或管理员终端执行。
- **计划任务运行时长限制（2026-12-24 踩坑修复）**：`CivilWarStats-Server` 必须保持 `ExecutionTimeLimit = PT0S`（不限时长）。PowerShell `New-ScheduledTaskSettingsSet` 默认给的是 `PT72H`，任务连续运行满 72 小时会被系统强制结束（守护 PowerShell 与 node 同时退出、无 exited 日志），表现为 `tailscale`/Funnel 正常但 8080 无监听、公网 502。修改任务设置时必须显式设 `PT0S`（并保持 `StartWhenAvailable=True`、`DisallowStartIfOnBatteries=False`、`StopIfGoingOnBatteries=False`）。故障时以管理员权限执行 `schtasks /Run /TN "CivilWarStats-Server"` 可立即恢复。
- **PATH 问题**：当前工具环境的 PowerShell 不识别 `git`、`schtasks`、`curl.exe`、`cmdkey` 等命令，需用绝对路径：`C:\Program Files\Git\cmd\git.exe`、`C:\Windows\System32\schtasks.exe`、`C:\Windows\System32\curl.exe`。
- **公网固定地址**：`https://civilwar-pc.tail75ab77.ts.net`（节点 `civilwar-pc`，Funnel 映射到 `127.0.0.1:8080`）。不要把节点改回 `civilwar` 或换主机名（会导致公网地址变化）；Funnel 只暴露 8080 一个端口，HTTPS 由 Tailscale 提供。
- **生产库数据**：`web/data/civilwar.db` 由用户自行恢复备份维护；任何测试/验证不得写入生产库，也不要用旧备份覆盖生产库（除非用户明确要求恢复）。`web/data` 的备份文件（`civilwar-before-restore-*`）不要删除。
- **Git**：仓库根在 `D:\lol-civil-war-stats`，remote `origin` = `https://github.com/levi6yy/lol-civil-war-stats.git`，分支 `main`；`.gitignore` 已排除 `node_modules/`、`dist/`、`logs/`、`web/data/`、`web/public/`、`ocr/models/*.onnx`、`*.tar.gz`、`shots/` 等。**永远不要提交 `web/data` 或任何密钥/账号文件**。当前机器 Git 用户配置 `levi6yy <levi6yy@users.noreply.github.com>`（仓库级）。

### 9. OCR 截图解析约束（2026-12-24 新增）
- **每队最多 5 名选手**：`electron/parser.js` 的 `parseScreenshot` 每个阵营（败方/胜方）最多输出 5 行。名字下方成就/图标被 OCR 成独立小行（如 `x4神`）时，必须按「紧贴上一名选手、无 `#`/`＃` 尾号、没有任何数值列、文本简短」过滤；过滤后若仍超过 5 行，按字段完整度只保留 5 行。不要为了“兼容更多行”放宽或移除该上限。

---

## 【历史决策与原因】

### 版本与架构演进
- **2.0.0 从桌面版改网页版**：原因是多人共用一份数据、队友浏览器直接访问；前端同一套 Vue 代码双端复用（桌面 IPC / 浏览器 `/api`），评分与解析继续放在 `electron/` 下由服务端直接 require，保证页面分数与桌面版同源、不分叉。`electron/` 命名保留至今（历史命名，实际纯 Node）。
- **2.1.0 权限升级为三级**（guest / 按赛季 admin / 唯一 super_admin）：原因是普通管理员只需管理自己赛季，不能动全局设置、账号和删赛季；权限存 `users.json` 的 `seasons` 数组不建表，方便备份迁移，且每次请求实时生效；服务端二次校验避免绕过前端。
- **完整备份改 `.tar.gz` 全量**：包含数据库、账号哈希、会话密钥、上传图与历史截图，解决换机/恢复后账号丢失、截图 404、所有人需重新登录的问题；恢复前自动留当前完整备份。踩坑：① Windows 下复制目录报 `EEXIST`（commit `5e122a5` 修复）；② 备份下载取消时服务端临时 tar 未清理（commit `d40024f` 修复，`clientGone` + `streaming` + cleanup 逻辑保留）。
- **公网方案演进**：
  - 【已作废】Cloudflare 快速隧道（`CivilWarStats-Tunnel`，临时域名、每次会变）→ 已被 Tailscale Funnel 取代。
  - 【已作废】Tailscale 私有 `serve`（仅 tailnet 内可访问）→ 改为 Tailscale Funnel 公网 HTTPS 固定域名。
  - 【已作废】旧节点 `civilwar`（`https://civilwar.tail75ab77.ts.net`）及其 `CivilWarStats-Watchdog` / `web/watchdog.ps1`（写死旧域名与旧任务名，目录 `C:\ProgramData\civilwar` 已不存在，任务当前未运行/未安装）→ 当前节点 `civilwar-pc`，由计划任务 `CivilWarStats-Server` + `start-web.ps1` 负责服务守护。
  - 选择 Tailscale Funnel 的原因：家宽无公网 IP 也能拿固定 HTTPS 域名，重启不变，不需要备案与证书，只暴露一个端口。
- **启动守护**：早期计划任务以登录用户身份运行，后改为 `SYSTEM` + `AtStartup`，使电脑重启未登录时朋友也能访问；`start-web.ps1` 自带 5 秒循环重启，node 崩溃自动拉起；日志落 `logs/`。
  - 2026-12-24 踩坑：建任务时 `ExecutionTimeLimit` 未显式设置，用了 PowerShell 默认 `PT72H`，任务跑满 72 小时后被系统终止导致公网 502（Tailscale/Funnel 正常、本机 8080 无监听）；已改为 `PT0S` 并通过重启任务验证。`powercfg` 当前卓越性能方案下交流电睡眠/休眠超时均为 0（不休眠）。
- **服务端性能与安全优化（2.0 后期至 2.1）**：
  - 选手详情只回传必要字段并启用 gzip（手机端切换选手加速）；`/assets` 长缓存 + `index.html` no-cache。
  - 读多写少查询加 15 秒内存缓存（`overview`/`ranking`/`playerDetail`），写操作后立即 `invalidateDbCache()`，避免看到旧数据。
  - OCR 改为串行队列（`enqueueOcr`/`pumpOcr`/`cancelOcr`），前端有真实进度/阶段提示、可取消；上传与粘贴图片走带进度上传；`/api/image`、`/api/shot` 加登录校验（图片鉴权）；`/api/thumb` 生成缩略图加速预览。
  - OCR 子进程自动使用项目内置 Python 运行时（`OCR_PYTHON`），解决 SYSTEM 自启下 PATH 找不到 `python` 的坑（commit `19d5dca`）。
  - 头像识别输出强制 UTF-8（`ocr/avatar_match.py`），解决 Windows 控制台编码导致英雄名乱码/错填（commit `1733e52`）。
  - `dbStats` 不再返回数据库文件绝对路径；`/api/config` 不返回部署目录，避免信息泄露（commit `27e3b07`）。
  - 对局列表分页/请求竞态保护、全局首屏骨架屏、移动端适配、空态统一与页面切换过渡（第一批至第三批体验优化 commits）。

### 选手（人）与账号模型
- 引入 `persons` 表 + `players.person_id`：原因玩家会改名/开小号，按账号统计会把一个人拆开；绑定后所有统计按人聚合，选手绑定页可手工合并/解绑，录入时填「选手（可选）」自动建档绑定。
- 账号解析保留「同尾号 + 名字相似 ≥0.6 视为同一账号」的模糊匹配：专为 OCR 把 ID 认错一两个字设计（会返回 `player_matches` 提示）；新 ID 才自动建账号。
- 选手绑定权限对普通管理员与总管理员一致（无需赛季限制）：绑定是跨赛季的数据修正，不属于某个赛季的对局写入。

### 评分模型演进
- **2.0 → 3.0** 三处偏离及原因：
  1. 承伤从「承伤占比 ÷ 经济占比」改为差值（百分点）：除法对辅助等低经济位置天然虚高（辅助经济占比 13~16%，同样承伤会算 1.0~2.0 倍），差值直观且公平。
  2. 阈值从职业赛固定线改成本库同位置温和标定（affine + shrink 0.45，向文档线×0.85 靠拢，最小样本 8）：职业线（如打野分钟插眼 S 0.60，实测全场 0.17）与内战分布差距太大，会「场场满分」。
  3. 加位置标准化（target 7.35 / 目标 σ 1.6 / k 限 0.65~1.0 只压不放）+ `posKeep` 默认 30% 保留旧版差距（0% 完全拉平、100% 还原旧版 1.9 分差，实测默认约 0.56 分差）：让五个位置天花板基本一致，分数表达「在本位置有多强」，而非位置好不好刷。
  - 其它修正：死亡代价改正向计分（原「越高越亏」会把 12 死的辅助判成 S）；辅助分钟经济反向；缺失维度覆盖 <50% 按 5 分（避免缺一项把总分打穿）；时长 <25 分钟 ×0.95、>40 ×1.05（碾压/鏖战修正）。
- **4.0 优化模型**（commit `73ddad1` 及后续）：
  - 原因：3.0 只算「相对本位置」的四维表现，没有对位压制、死亡占比等更直接的内战指标，且 3.0 维度缺失给 5 分中性会「白送分」。
  - 设计成独立模型注册表（`MODELS`）+ `computeV4MatchMetrics`，共享原始数据与库结构，切换只重算；9 项指标 / 五维（新增对位线、死亡占比；去掉 3.0 的分钟经济/分钟伤害/承伤差等）；对位只在双方同位置恰好 1 人时计算（避免双辅助等异常数据）；分位标定用 `n/(n+20)` 混合并强制对位线对称；缺失维度不计入加权；位置标准化 target 6.5 / σ 1.5 / k 0.65~1.0，固定 `posKeep=0`；4.0 下隐藏 3.0 权重面板（权重是常量）。
  - 双模型列并存（`score_default/optimized`、`rank_*`、`detail_*`、`tags_*`）：原因是访客可自由切换 3.0/4.0 且不能互相覆盖；公共列由当前主模型维护，保留对旧版搜索/概览的兼容。踩坑：4.0 不计算的旧指标列没赋值导致入库 `bind undefined`（commit `0d5756a` 修复，现显式置 null）。
  - 排行榜按当前模型展示关键数据（3.0 四维 / 4.0 九项指标）；选手详情按 3.0/4.0 双版式展示。
  - 数据管理新增「排行榜默认最少场次」设置（默认 6）。
  - 《评分细则.txt》是 3.0 的完整说明；4.0 暂无独立文档，以 `electron/metrics.js` 常量和注释为准。

### 对局编辑与录入
- 2026-12-24 前 `saveMatchEdit` 只改明细统计字段，选手绑定与截图保留；用户提出「录入后 ID 错了无法修改」后扩展为：
  - 弹窗「选手 / 账号」拆成「选手 ID」与「选手（可选）」两列，与 `ImportView` 录入交互一致；保存失败不关闭弹窗。
  - 默认按以下取舍实现（用户未明确反对，保留为当前约定）：改走旧 ID 后若旧 ID 全库无对局自动清理空账号（避免留错号；若用户希望保留旧账号需先确认再改）；编辑页清空「选手（可选）」即解绑该账号（账号级全局生效）；同局最终 ID 不得重复、不得为空。
  - 需要赛季权限的校验沿用现有 `canManageSeason` + `seasonTargetsOf('saveMatchEdit')`（原赛季 + 目标赛季），无需改权限表。
- 录入页（`ImportView`）三条路：截图 OCR、粘贴 AI 文字、手工填写；`ai-prompt.js` 给 AI 的提取提示词（要求只输出纯文本竖线表格、不写 `#尾号`、数字不带单位、缺项留空）。`text-parser.js` 宽容解析 markdown 表格/全角/k/万/缺列/乱序。`parser.js` 做截图列解析与双图对齐、缺列反推、插眼单数字多裁剪投票（commit `c4729ef`）。
- **OCR 单队 6 人 bug（2026-12-24）**：结算截图里「芝士睡了#34990」名字下方的成就图标行被 OCR 识别为低置信度 `x4神`，它含数字/字母绕过旧噪声过滤，又被单独聚成一行（与上一行仅差 ~17px，正常选手行距 ~69px），最终在基础图和高阶图都变成第 6 名选手（无任何数值列）。修复：① `parseScreenshot` 用相邻候选行距中位数 `step`，过滤紧贴上一行（间距 `< 0.6 × step`）、无 `#`/`＃`、无任何数值字段、文本 ≤6 字的子行；② 每队硬上限 5 人，超出时优先保留数据完整（再按带 `#`、行序）的 5 行。验证：用户反馈的两张生产上传图完整 `parseScreenshot → collectMissingCells → 补识别 → mergeParsed` 后 5+5=10 人、无缺字段警告；此前 3 组上传截图回归均为 5+5；合成噪声行用例验证 5 人上限。
- 英雄库：`electron/champions-data.js` 补齐国服 173 名英雄与别名，`syncChampionLibrary()` 增量同步；`champion-positions.js` / `champion-classes.js` 提供位置与坦克/刺客分类用于评分微调；头像库 `英雄头像/`（173 张 PNG + 1 个其他文件）。
- 历史决策记录（commit 摘要）：对局列表可直接改赛季并自动登记；冻结表头/选手列用实色背景消除透明重叠（commit `20cc1b9`）；对局列表支持分页；录入默认选中第一个赛季；`previewMetrics` 用于录入页试算但不入库。

### 已作废 / 不再使用的旧方案（保留防复用）
- 【已作废】Cloudflare 快速隧道（会变临时域名）与 `CivilWarStats-Tunnel` 任务。
- 【已作废】Tailscale 私有 `serve`（仅 tailnet 内）；旧节点 `civilwar`（`civilwar.tail75ab77.ts.net`）及看门狗 `CivilWarStats-Watchdog`/`web/watchdog.ps1`（指向旧域名与旧任务名，文件仍在 `web/` 但未生效；`web/tunnel-run.ps1` 同理为旧隧道遗留）。
- 【已作废】两级权限（游客 / 管理员）时代：所有管理员全权、无赛季隔离（2.0 早期）→ 2.1.0 三级权限取代；`web/README.md` 第三节仍保留旧两级描述，以 README.md 和代码为准。
- 【已作废】评分 2.0 口径（承伤占比÷经济占比、职业固定阈值、无位置标准化、无 4.0）→ 3.0/4.0 取代；原《评分 2.0》文档已被 commit `0d1eb77` 移除，只在 `评分细则.txt` 中作为对比出现。
- 【已作废】“当前只有默认模型 3.0”的旧说明（`评分细则.txt` 第十二节、旧 README 残留）→ 现已有 3.0 + 4.0 双模型，文档待更新。
- 【已作废】`/api/config` 返回 `version: '2.0.0'` 的默认值（`process.env.APP_VERSION || '2.0.0'`）与 `package.json` 2.1.0 不一致——属历史遗留，不是有效版本来源。

---

## 【待跟踪事项】

- **文档同步**：`评分细则.txt` 尚未写入 4.0 的 9 项指标、五维权重、对位线、标定与缺失规则；`README.md` / `web/README.md` 仍有两级权限、只有 3.0 或旧域名 `civilwar.tail75ab77.ts.net` 的残留描述（且 README 说 `CivilWarStats-Watchdog` 仍存在，实际 `C:\ProgramData\civilwar` 已不存在、当前只确认 `CivilWarStats-Server`）。后续涉及对外说明时一并更新，代码为准。
- **4.0 与 3.0 共用的 `scoring_tuning`**：`recalibrateV4` 会把 `settings.scoring_tuning` 写成 `{ posKeep: 0, winMod: 0.04 }`；之后切回 3.0 时 `winMod` 会沿用最近保存值而非默认 0.08，`posKeep` 也可能被 4.0 标定置 0。如用户反馈切模型后 3.0 位置差/胜负系数变了，先检查这里；要彻底解决需拆分模型独立的 tuning 键（改动前确认并回归两套模型）。
- **`saveMatchEdit` 边界取舍待用户确认**（当前按默认实现，如用户提出再改）：① 旧 ID 改走后全库无对局自动删除 `players` 空账号，用户可能想保留旧账号；② 编辑页清空「选手（可选）」会解绑该账号（账号级全局生效）。
- **缺少数据库唯一约束**：`match_details` 没有 `(match_id, player_id)` 唯一索引，同局重复账号仅靠 `saveMatchEdit` 应用层校验；直接改库或未来新写入路径要自己保证，否则统计会重复计数。
- **生产库数据以用户恢复的备份为准**：生产 `web/data/civilwar.db` 由用户自行恢复（2026-12-24 为 88 局/880 明细/96 账号/68 选手）；恢复后 `replaceDbFromBuffer` 触发重新标定；旧备份 `civilwar-before-restore-20261202-183157.tar.gz` 保留在 data 目录，不要删。
- **管理员账号**：临时总管理员 `admin`（历史曾重置密码，之后用户恢复过备份并可能改过密码，当前密码未知、不要写进代码或文档）。总管理员唯一规则由 `ensureSingleSuper` 保证（优先 `levi6y`）。
- **运维注意**：
  - 服务以 `SYSTEM` 运行，维护终端非管理员时结束 8080 进程/操作计划任务需 UAC 提权；`start-web.ps1` 会自动拉起，但 `start-web.ps1` 修改后需重启任务才生效。
  - 公网不可达排查顺序：本机 `http://127.0.0.1:8080/api/health` → 若 8080 无监听先看 `logs/service.log`/进程，多为计划任务被停（含历史上默认 72h `ExecutionTimeLimit` 的坑，现已设 `PT0S`），管理员权限 `schtasks /Run /TN "CivilWarStats-Server"` 重启；本机正常再看 `tailscale status --json`（节点 `civilwar-pc`）→ `tailscale funnel status`（Funnel on + `civilwar-pc.tail75ab77.ts.net` → `127.0.0.1:8080`）。当前没有看门狗任务，`web/watchdog.ps1` 为旧遗留脚本，勿直接拿来用（写死旧域名/旧任务名）。
  - `web/tunnel-run.ps1`、`web/watchdog.ps1` 为旧公网方案遗留文件，若后续清理请先确认不被计划任务引用。
- **小遗留**：`/api/config` 返回的 `version` 默认仍写死 `2.0.0`（与 `package.json` 2.1.0 不一致，除非设置 `APP_VERSION`）；`web/README.md` 中 Tailscale 示例主机名是旧的 `civilwar`。
- **性能/体验后续可关注**：4.0 标定 `readV4Rows` 从公共 `score_detail` 读取 9 项原始值（依赖公共列为当前主模型的 4.0 detail）；若未来新增第三套模型，需要重新审视 `writeDetailScores` 公共列与标定读取的耦合。生产库无定时自动备份（只有总管理员手动完整备份），可考虑定期备份提醒。
- **维护流程提醒**：每次维护后如产生新约定/规则变更/新坑 → 更新本文件并提交推送 Git；未新增重要约定则不改动；无需求冲突时不得擅自修改【硬性约束】内的任何条目。