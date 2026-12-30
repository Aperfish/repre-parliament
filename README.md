# 众议院

千年科技学院 | TSL分部的互动议会图。前台 `https://tsl.asatorina.top/`，管理台 `/console`。

零依赖的 Node 24 应用，数据存 SQLite。席位排布移植自 parliamentarch（Wikimedia 议会图工具用的库，BSD-3，见 `LICENSE-parliamentarch.txt`）。

## 线上位置（tyvps）

| 内容 | 位置 |
| --- | --- |
| 程序 | `/opt/repre-parliament`，容器 `repre-parliament`，只监听 `127.0.0.1:8096` |
| 数据 | `/opt/repre-parliament/data`：`parliament.db`、`logos/`、`avatars/`（头像缓存）、`backups/`（有改动的日子，改动前自动存一份 JSON，留 60 份，可在管理台导入） |
| 反向代理 | `/opt/1panel/www/conf.d/tsl.asatorina.top.conf`，副本在 `deploy/`。手工添加，1Panel 网站列表里看不到 |
| 证书 | 沿用博客的 `*.asatorina.top` 通配证书 |

## 前台

三屏：议会、动态、小镇。样式按 [ark-ui](https://github.com/Brandon030722/ark-ui-skill) 的 `ark` 风格、`maximal` 档做，没有用到它的代码和素材。议会图只由 `chamber.js` 画（管理台预览也用它），外圈的刻度、指针和席位框在 `gauge.js`，两者用同一套坐标。背景的分段弧线和刻度（`.outriggers`）与议会图共用圆心。弧线上的光带随派系或席位变色，离开议会时暂停。

- 动效只动 `transform`、`opacity` 和一次性的 `clip-path`。系统设了“减少动态效果”时全部关闭，内容照常显示。
- 开场每个标签页只放一次，点一下或滚一下就跳过。
- 滚动联动用 CSS 的 `animation-timeline`，不支持的浏览器只是少了这层效果。

动态和小镇的数据由 `server/feed.js` 在服务端取，存进数据库，对方打不开时继续显示上次的内容，失败后 5 分钟再试：

| 内容 | 来源 | 多久取一次 |
| --- | --- | --- |
| 公告 | 管理台“动态”一栏 | 实时 |
| 服务器更新 | `https://zenoxs.cn/updates`（解析网页，官网改版后可能要跟着改） | 1 小时 |
| 社区 | `https://zenoxs.cn/api/community/posts`（公开接口，不用登录），只留名单里的人发的 | 15 分钟 |
| 隐私协议、服务条款 | 博客首页里的 `#privacyContent`、`#termsContent`，点页脚的按钮在本站弹窗显示 | 12 小时 |
| 小镇 | `https://zenoxs.cn/api/towns/recruitment`，按“排布与文字”里的“官网小镇名”找，留空就不显示这一屏 | 30 分钟 |

动态页的“刷新”按钮（`POST /api/feed`）会马上重读公告、服务器更新和社区。官网最多每分钟读一次，所有访客合计；一分钟内再点，直接给刚读到的内容。

官网接口里带有联系人的 QQ 号，程序不保存也不公开。

社区动态按 UUID 对人（没有 UUID 的成员按 ID），所以改名不影响；名单里加了人，15 分钟内会带出他以前发的，删了人马上不再显示。社区接口只能从最近的往前翻，平时翻到上次读过的地方就停，每天完整读一遍（最多 40 页，1200 条），在社区删掉的动态最迟一天后从这里消失。照片由访客的浏览器直接从官网加载，不经过本站。

## 玩家改名

有 UUID 的成员每天按 UUID 向 Mojang 查一次当前 ID（每秒一人，被限流就停下，稍后接着查），改了名就自动更新，旧名记入曾用名。到没到时间看数据库里记的上次检查，不受服务器每天重启影响。管理台“玩家改名”一栏能看结果，也能马上检查。

- 新 ID 已被名单里另一席占用时，两边都不动，列在“需要处理”里。两人互换 ID 会一起更新。
- 曾用名按 UUID 存，删除后撤销、导入没有曾用名的旧文件都不会丢。
- 没有 UUID 的成员无法跟踪：在编辑框里点“在 NameMC 核对”，找到账号后填 UUID，再点“按 UUID 查现在的 ID”，保存时旧名自动记为曾用名。
- 不从 NameMC 抓数据：它用人机验证拦程序，也没有公开接口。它的当前 ID 本来就来自 Mojang。

## 账号与认领

访客用博客（Halo）账号登录，填自己的游戏 ID 认领成员，生效后可以自己改简介。

管理台“认领申请”里的“自动批准”默认开启：认领在席成员马上生效，标记为“自动批准”，发现冒认可以随时解除。程序无法证明对方是本人，所以下面几种仍然等管理员处理：

- ID 不在席，申请入席（要选派系）。
- 同一个成员还有别人在申请。
- 这个账号 30 天内被拒绝或解除过，或者认领过别的成员。这样一个账号不能挨个占席位改简介。

关掉以后，所有认领都要管理员批准。开关只影响之后提交的申请。

登录过程：`/auth/login` 把随机数存进浏览器 cookie，只把它的哈希带去博客域名下的 `/repre-connect`。那个地址由博客的 nginx 转给本程序（`deploy/repre-connect.conf`），程序拿 Halo 的 `SESSION` 向 `HALO_URL` 问一次当前用户，发一个 60 秒内用一次的授权码，跳回 `/auth/callback` 换成本站会话。Halo 的 cookie 不保存、不记日志。

| 环境变量 | 说明 |
| --- | --- |
| `PUBLIC_URL` | 本站地址，登录后只会跳回这里 |
| `BLOG_URLS` | 博客地址，逗号分隔，第一个是默认；只会跳到这些地址 |
| `HALO_URL` | 从容器里访问 Halo 的地址 |

三个都设置才启用。去掉任意一个再 `docker compose up -d`，登录入口就消失，已有数据不受影响。

- 数据库里存：博客用户名、显示名、头像路径、博客注册时间（用来识别同名重新注册的账号）。不存邮箱和手机。
- 认领跟着 UUID 走；没有 UUID 的成员，认领跟着成员本身。成员被删除后认领会保留，席位恢复就自动接上。
- 公开数据只有 `claimed: true`。认领关系只在 `parliament.db` 里，管理台导出的 JSON 和 `backups/` 都不含它，换机器时要连数据库一起搬。

博客站点配置 `/opt/1panel/www/conf.d/asatorina.top.conf` 里手工加了 `location = /repre-connect`（即 `deploy/repre-connect.conf`）。在 1Panel 里改过博客网站设置后，要确认它还在，否则登录会失败。

Cloudflare 会把 JS/CSS 的浏览器缓存改成 4 小时，所以页面里的脚本和样式地址都带内容版本号（`/v/<版本>/…`），发布后立即生效。

## 常用命令

设置或重置管理密码：

    ssh -t tyvps "docker exec -it repre-parliament node server/set-password.js"

更新程序（在本目录运行，不碰线上数据）：

    tar -czf - --exclude=./data --exclude=./test --exclude=./dev --exclude=./.git . | ssh tyvps "tar -xzf - -C /opt/repre-parliament && cd /opt/repre-parliament && docker compose up -d --build"

本地运行与测试：

    node server/set-password.js
    node server/index.js
    node --test

本地试登录（假博客，任何用户名都能登录）：

    node dev/fake-blog.js 8104 http://localhost:8103
    PORT=8103 PUBLIC_URL=http://localhost:8103 HALO_URL=http://localhost:8104 BLOG_URLS=http://localhost:8104 node server/index.js

`server/seed.json` 只在数据库为空时写入，之后的增删都在管理台里做。
