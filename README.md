# 众议院

千年科技学院 | TSL分部的互动议会图。前台 `https://repre.asatorina.top/`，管理台 `/console`。

零依赖的 Node 24 应用，数据存 SQLite。席位排布移植自 parliamentarch（Wikimedia 议会图工具用的库，BSD-3，见 `LICENSE-parliamentarch.txt`）。

## 线上位置（tyvps）

| 内容 | 位置 |
| --- | --- |
| 程序 | `/opt/repre-parliament`，容器 `repre-parliament`，只监听 `127.0.0.1:8096` |
| 数据 | `/opt/repre-parliament/data`：`parliament.db`、`logos/`、`avatars/`（头像缓存）、`backups/`（有改动的日子，改动前自动存一份 JSON，留 60 份，可在管理台导入） |
| 反向代理 | `/opt/1panel/www/conf.d/repre.asatorina.top.conf`，副本在 `deploy/`。手工添加，1Panel 网站列表里看不到 |
| 证书 | 沿用博客的 `*.asatorina.top` 通配证书 |

## 玩家改名

有 UUID 的成员每天按 UUID 向 Mojang 查一次当前 ID（每秒一人，被限流就停下，稍后接着查），改了名就自动更新，旧名记入曾用名。到没到时间看数据库里记的上次检查，不受服务器每天重启影响。管理台“玩家改名”一栏能看结果，也能马上检查。

- 新 ID 已被名单里另一席占用时，两边都不动，列在“需要处理”里。两人互换 ID 会一起更新。
- 曾用名按 UUID 存，删除后撤销、导入没有曾用名的旧文件都不会丢。
- 没有 UUID 的成员无法跟踪：在编辑框里点“在 NameMC 核对”，找到账号后填 UUID，再点“按 UUID 查现在的 ID”，保存时旧名自动记为曾用名。
- 不从 NameMC 抓数据：它用人机验证拦程序，也没有公开接口。它的当前 ID 本来就来自 Mojang。

## 账号与认领

访客用博客（Halo）账号登录，填自己的游戏 ID 认领成员，管理员在 `/console` 批准后生效，之后可以自己改简介。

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
