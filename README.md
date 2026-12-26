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

## 常用命令

设置或重置管理密码：

    ssh -t tyvps "docker exec -it repre-parliament node server/set-password.js"

更新程序（在本目录运行，不碰线上数据）：

    tar -czf - --exclude=./data --exclude=./test --exclude=./.git . | ssh tyvps "tar -xzf - -C /opt/repre-parliament && cd /opt/repre-parliament && docker compose up -d --build"

本地运行与测试：

    node server/set-password.js
    node server/index.js
    node --test

`server/seed.json` 只在数据库为空时写入，之后的增删都在管理台里做。
