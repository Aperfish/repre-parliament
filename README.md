# 众议院

千年科技学院 | TSL分部的互动议会图。前台 `https://tsl.asatorina.top/`，管理台 `/console`。

想一起改，看 [CONTRIBUTING.md](CONTRIBUTING.md)。

零依赖的 Node 24 应用，数据存 SQLite。席位排布移植自 parliamentarch（Wikimedia 议会图工具用的库，BSD-3，见 `LICENSE-parliamentarch.txt`）。

## 线上位置（tyvps）

| 内容 | 位置 |
| --- | --- |
| 程序 | `/opt/repre-parliament`，容器 `repre-parliament`，只监听 `127.0.0.1:8096` |
| 数据 | `/opt/repre-parliament/data`：`parliament.db`、`logos/`、`avatars/`（头像缓存）、`backups/`（有改动的日子，改动前自动存一份 JSON，留 60 份，可在管理台导入） |
| 反向代理 | `/opt/1panel/www/conf.d/tsl.asatorina.top.conf`，副本在 `deploy/`。手工添加，1Panel 网站列表里看不到 |
| 证书 | 沿用博客的 `*.asatorina.top` 通配证书 |

## 前台

四屏：议会、动态、机器、小镇。样式按 [ark-ui](https://github.com/Brandon030722/ark-ui-skill) 的 `ark` 风格、`maximal` 档做，没有用到它的代码和素材。议会图只由 `chamber.js` 画（管理台预览也用它），外圈的刻度、指针和席位框在 `gauge.js`，两者用同一套坐标。背景的分段弧线和刻度（`.outriggers`）与议会图共用圆心。弧线上的光带随派系或席位变色，离开议会时暂停。

- 动效只动 `transform`、`opacity` 和一次性的 `clip-path`。系统设了“减少动态效果”时全部关闭，内容照常显示。
- 开场每个标签页只放一次，点一下或滚一下就跳过。
- 滚动联动用 CSS 的 `animation-timeline`，不支持的浏览器只是少了这层效果。
- 首页和机器页之间的过渡在 `passage.css`、`passage.js`：两页的地图共用 `view-transition-name: atlas`，同一个地点在屏幕上的位置不变（`sites.js` 的 `note()` 把视野和地图中点记进 `sessionStorage`，`machines.js` 的 `handedOver()` 换算）。斜边从首页地图的边缘扫过整页，把它展开成全屏，清单窗口随后滑入；返回时收拢。做法是一个倾斜的框往一边移，框里的画面反向移，所以不用重画。不支持跨页 View Transitions 的浏览器用斜切的幕布，减弱动态效果时直接切换。
- 切换时主线程很忙，所以过渡里只能动 `transform` 和 `opacity`，由显卡独立完成；浏览器默认会连大小一起动画，`passage.js` 的 `move()` 把它换掉了。新页面第一次绘制要一点时间，`move()` 等三帧后把动画拨回起点（暂停再放开会让整页重画一遍，更卡）。快滚到机器一屏时，支持的浏览器用 speculation rules 把 `/machines` 在后台打开，并按首页此刻的视野画好；后台页面里浏览器不启动 worker、不加载懒加载图片，所以这时由页面自己画、图标立即加载。量卡顿要用 CDP 接到 tab 上，直接接页面会关掉预渲染。
- 首页快滚到机器一屏时，支持的浏览器（Chrome、Edge）会在后台把 `/machines` 整页准备好（speculation rules），点击后直接显示。它只认不带 `#` 的地址，所以要打开哪台机器、地图当时的位置，都写在 `sessionStorage` 的 `repre-view` 里带过去。
- 机器一屏（`sites.js`）与机器页共用 `atlas.js`、`atlas.css`、`register.js`。这里的地图只能看、不能拖，免得挡住滚动；快滚到时才画，并预先取好机器页。

动态和小镇的数据由 `server/feed.js` 在服务端取，存进数据库，对方打不开时继续显示上次的内容，失败后 5 分钟再试：

| 内容 | 来源 | 多久取一次 |
| --- | --- | --- |
| 公告 | 管理台“公告” | 实时 |
| 服务器更新 | `https://zenoxs.cn/updates`（解析网页，官网改版后可能要跟着改） | 1 小时 |
| 社区 | `https://zenoxs.cn/api/community/posts`（公开接口，不用登录），只留名单里的人发的 | 15 分钟 |
| 隐私协议、服务条款 | 博客首页里的 `#privacyContent`、`#termsContent`，点页脚的按钮在本站弹窗显示 | 12 小时 |
| 机器位置图的底图 | `https://map.zenoxs.cn/api/v1/worlds/<世界>/marker-sets`，玩家在服务器地图上登记的建筑轮廓、道路和地标 | 6 小时 |
| 小镇 | `https://zenoxs.cn/api/towns/recruitment`，按“排布与文字”里的“官网小镇名”找，留空就不显示这一屏 | 30 分钟 |

动态页的“刷新”按钮（`POST /api/feed`）会马上重读公告、服务器更新和社区。官网最多每分钟读一次，所有访客合计；一分钟内再点，直接给刚读到的内容。

官网接口里带有联系人的 QQ 号，程序不保存也不公开。

社区动态按 UUID 对人（没有 UUID 的成员按 ID），所以改名不影响；名单里加了人，15 分钟内会带出他以前发的，删了人马上不再显示。社区接口只能从最近的往前翻，平时翻到上次读过的地方就停，每天完整读一遍（最多 40 页，1200 条），在社区删掉的动态最迟一天后从这里消失。照片由访客的浏览器直接从官网加载，不经过本站。

## 机器点位

`/machines` 一页：按产出或名字找机器，复制 `/phome 名称` 传送过去。`/machines#<编号>` 直接打开一台机器或一个区域，`/machines#item=沙子` 列出产沙子的机器。页面数据直接写在网页里，另有公开接口 `/api/machines`。

- PHome 是游戏里小镇的公共传送点，只有本镇成员能用，镇长和副镇长在 `/phome` 界面里管理。官网没有它的接口，所以在管理台“机器点位”里照着游戏登记：名称要一模一样，坐标在界面上指着传送点就能看到。游戏里改了名或挪了位置，这里也要改。
- 机器可以选一个 PHome、填自己的坐标，或者两样都填。都填时，页面自动算出“落地后往东北走 42 格”；只选 PHome 就当机器在传送点旁边。
- 一片地方有很多机器时，在管理台“新增区域”：选一个 PHome 和一个派系的徽标，里面的机器共用这个 PHome，登记时只填各自的坐标。前台按区域收在一起，地图上离得近时合成一个点，放大后散开。
- 坐标框（`public/place.js`）认得 F3+C 复制的内容、3D 地图的网址、游戏里 PHome 的说明文字和三个数字。
- 机器页是铺满整页的地图加两个悬浮窗口（`machines.html`、`machines.css`、`machines.js`）：左边是清单，可以收起；选中机器或区域后，详情窗口从靠近图钉的一侧展开。1000 像素以下清单是从底部拉起的一页，详情从底部滑出。`atlas.js` 的 `free` 告诉地图四边各被窗口占了多少，对焦、连线的标签都避开它；窗口开合、改变大小后要调用 `atlas.settle()`。地图飞行时只画目的地那一档，旧线条渐隐。
- 平面图（`public/atlas.js`）按坐标画，不依赖官网；“看 3D 实景”嵌入官网的 3D 地图，网址带 `?world=&x=&y=&z=` 就会对准那里。官网打不开时只少了地标和 3D。
- 地形（`public/terrain/`）由 `node dev/terrain.mjs [缓存目录]` 从官网公开群系数据生成。三个世界每 64×64 格记录海面占比、按群系估计的相对高低（不是真实海拔）和地貌类别。分五档切块，低精度按陆地格数最多的地貌设色，再放大到超过原始精度时插值。三界压缩后共约 7.2 MiB，1440×900 看主世界全部机器约下载 172 KiB。世界边界扩大后手动重跑，指定缓存目录可复用已下载的文件（解压后约 180 MB）。
- 地图区域用 `endfield` 风格、`maximal` 档。三界共用深色底，地貌只用等高线和波点上色，海岸线是蓝色，海的深浅只用波点大小表示。陆地、海面与虚空的点距不同，点径随相对高低变化。线和点以及近景 16×16 格区块线由 `terrain-make.js` 在后台线程（`terrain-worker.js`）按世界坐标画好。色表顺序也是分块内的类别编号，调整顺序要重新生成。`terrain.js` 选精细度、对齐和贴图，`chart.js` 画标尺、十字、地标和选中机器的准线。
- 安芸工业区一带（X −22528～−18944，Z 9216～13824，2027-01-01 的存档）盖着逐格的俯视图，颜色照原样不压暗，边缘和没人去过的地方散成波点，露出下面的等高线。范围写在 `public/survey.js` 的 `SURVEYS`。图在 `public/survey/`，分三档：一个像素 1、2、4 格，每块 256 像素，共约 8.5 MB；地图放大到看得清时，才按视野下载需要的几块。由 `node --max-old-space-size=6000 dev/survey.mjs <Xaero 区域文件夹> <游戏 jar>` 从玩家电脑里 Xaero 世界地图的存档生成：主世界的文件夹是 `xaero/world-map/Multiplayer_mc.zenoxs.cn/null/mw$1873175241`，方块颜色取自 jar 里的材质。地方有变化，或要补上缺口，先在游戏里走一遍让 Xaero 更新，再重跑；要给别的地方加图，在 `SURVEYS` 里加一行。
- 选中一台机器时，地图推近到刚好框住它和附近的邻居，并连上细线：两万格内最近的 3 台机器用实线、3 个地标用点线，标出水平直线距离；远得多的只指到边缘。鼠标停在图钉上（或键盘聚焦）也会连线，但不移动地图。规则在 `atlas.js` 的 `around()` 和 `pick()`，画法在 `chart.js` 的 `connect()`。
- 产出可以选游戏里的全部物品（`public/item-names.js`，由 `node dev/items.mjs <版本>` 从 Mojang 的游戏文件生成，服务器升级后重跑一次）。常用的别名和“经验”“羊毛”这类统称在 `public/items.js`。图标在 `public/img/items/`，按物品 ID 命名，取自 [Minecraft Wiki](https://minecraft.wiki)（`Invicon_*`，版权归 Mojang），Wiki 没有的取自游戏文件。没收录的名字也能填，用木桶图标。
- 访客登记机器要用博客账号登录，每人一天最多 30 台，管理员在 `/console` 核对、修改、批准后才公开。申请记在 `machine_requests` 表，处理完 90 天后删除，不进导出文件；机器和 PHome 会进导出文件和 `backups/`。

## 管理台

`/console`，样式按 ark-ui 的 `ark` 风格、`moderate` 档。首页是六个大板块，每块显示现状和一个最常用的操作；有待审核的申请时，“审核”变成白底，可以直接批准。

- 板块写在地址里，可以收藏或发给协管：`#review` 审核、`#members` 成员、`#machines` 机器、`#notices` 公告、`#names` 改名、`#changes` 操作记录、`#settings` 设置。筛选也在里面，例如 `#members/<派系>`、`#machines/repair`、`#machines/phomes`。
- 成员可以勾选（按住 Shift 连选）后一起移到别的派系，也可以拖到上方的派系名上，都能撤销。接口是 `members/move` 和 `members/arrange`。
- `Ctrl K` 搜索成员、机器、公告，或直接执行操作。
- 代码在 `public/console/`：`desk.js` 存数据、发请求，`ui.js` 是提示和对话框，其余一个文件管一个板块。

## 操作记录和撤销

管理台、agent、访客（认领和改简介）以及自动改名造成的每次改动都记在 `changes` 表，保留 180 天，在 `#changes` 查看，可以整批撤销；撤销本身也是一条记录，再撤销它就恢复了。

- 代码在 `server/journal.js`。所有写入都经过 `store.change()`（不影响公开页面的用 `store.recorded()`），它比较改动前后的表，存下有变化的行，所以新加的功能只要用这两个函数就自动有记录。加了新表要在 `journal.js` 的 `TABLES` 里登记。
- 撤销前逐项核对现在的内容，后来又被改过的就整批拒绝，不会盖掉别人的改动。席次变化不算冲突。
- 整份导入只有站长能撤销。记录不进导出文件和 `backups/`。

## 用博客账号登录管理台

站长和协管第一次在登录页点“用博客账号登录”，再输入一次自己的密码，账号就绑定了，以后不用输密码。代码在 `server/editors.js`，绑定记在 `owner_account`、`helper_accounts` 表。

- 博客只用来确认是谁，权限全在本站：绑定不改变对方在博客里的角色。
- 站长只能绑一个账号，绑定后那个博客账号就等于站长，要开两步验证。改主密码（管理台或 `set-password.js`）会解除绑定，并收回站长自己的 agent 密钥，被盗号时用它把人踢出去，再检查一遍协管列表。
- 一个博客账号只能绑一个人。站长在“协管密码”里可以解除，解除后从那里登录的设备全部退出。
- 收回协管密码，绑定、登录和他的 agent 密钥一起失效。博客账号注销后被别人重新注册，绑定也不会留给新主人。

## 给 agent 用（MCP）

地址是 `https://tsl.asatorina.top/mcp`（`server/mcp.js`，Streamable HTTP，无会话）。站长和协管都在管理台“设置 → Agent 密钥”里给自己的 agent 建密钥，每人最多 10 把，只存哈希，每把可以选“可以写入”或“只查询和提方案”。建好后页面直接给出 Claude Code、Codex 和 JSON 配置。

- `server/agent.js` 把内置工具和自动发现的功能合成一份清单，供本站 MCP 和 Halo 插件共用。修改分两步，`preview_changes` 试算后回滚，返回逐条对比，`apply_changes` 只写入预览过的那些行。预览 30 分钟有效，存在内存里，网站重启就作废。让用户看过再写入，靠的是工具说明和客户端的授权提示，程序无法强制。
- agent 只能撤销自己那把密钥做的改动；不能改密码、管协管、导入数据，也不能开关“认领自动批准”。
- 每把密钥每分钟最多 120 次请求。只实现以 `initialize` 开头的协议版本（到 2025-11-25）；2026-07-28 起的新版请求会得到普通的 400，同时支持两种的客户端会自动退回旧版。

### 让新功能自动加入 MCP

每个功能在 `server/` 下放一个 `*.feature.js`，默认导出一个定义。启动时 `features.js` 按文件名加载，重名或定义不合法会阻止启动。无需另改 MCP 清单。普通路由、管理台专属功能、前端页面和数据目录不参与发现。密码、密钥、导入和站长专属功能不要放进功能模块。

- 查询参照 `feed.feature.js`。设置 `kind: 'query'`、工具名 `name`、标题 `title`、说明 `description` 和 `run`。可选的 `fields` 写成 `{ keyword: '搜索词' }`，自动生成可选字符串参数。处理函数接收只读方法 `{ state, listMachines, readFeed }` 和参数，返回对象。所有 Agent 密钥可用。只有指定 `publicGet: 'feed'` 才同时公开给未登录的访客，路径为 `GET /api/feed`。
- 修改参照 `faction-add.feature.js`。使用 `kind: 'change'` 和 `对象.操作` 格式的名称。每个字段给出 `kind`（string、number、list、place）、说明 `say`，必填时加 `must: true`。操作自动进入 `preview_changes` 的选项、说明和参数检查，不生成直接写入工具。可选的 `consolePost: 'factions'` 让已登录的站长和协管通过 `POST /api/console/factions` 复用该处理函数。业务校验放在 store 中，两端都要经过。只允许同步执行可回滚的数据库修改，新表要在 `server/journal.js` 登记，禁止异步、网络和文件写入。
- 运行 `npm test`。重新构建镜像并部署后，客户端下次请求 `tools/list` 就能看到新清单。已有连接若缓存了清单，刷新或重连即可。本站没有常驻推送连接。

### 协作者直接发布的独立页面

协管的 agent 可以做单独的页面，例如交通地图，发布后马上在 `/p/<名字>` 上线，不经站长审核，首页页脚会列出链接。代码在 `server/pages.js`，外壳是 `public/page.html`。

- **谁能发**：站长先在“协管密码”里点“允许发布页面”，协管再建一把“可以发布页面”的 Agent 密钥。站长随时可以取消，已有的密钥马上失去这项权限，已发布的页面留着。
- **怎么发**：`preview_page` 生成预览网址，2 小时有效；`publish_page` 原样发布。只改数据用 `preview_changes` 的 `page.data`，有写入权限的密钥都能用。每次都进操作记录，能退回上一版。
- **隔离**：页面在没有同源权限的沙箱里（响应头 `CSP: sandbox` 加 iframe 的 `sandbox`），读不到 cookie、存储和管理台，不能提交表单，只能访问本站公开的内容，也不能把自己跳到别的网站。改 `FRAME_CSP`、`SANDBOX` 或外壳的 CSP 时，要在真实浏览器里登录站长账号，用一个专门搞破坏的页面试一遍。
- **给页面用的东西**：静态文件带 `Access-Control-Allow-Origin: *`，所以页面能引用本站的字体、样式和模块；自己的数据在 `window.tsl.data`。
- **下架**：在管理台“设置 → 独立页面”里。站长下架的，只有站长能恢复、删除或撤销。
- 最多 30 个页面，每页 300 KB，数据 200 KB。内容按哈希存在 `page_bodies`，不进导出文件和每日 JSON，只随数据库备份。

### 可选：加进博客的 MCP

`deploy/halo-plugin/` 是一个小 Halo 插件，把同样的工具加进 Halo 官方的 MCP Server（`https://asatorina.top/mcp`），让站长的同一个 agent 既能管博客又能管这里。协管不需要它，不装也不影响别的。

- 管理台“设置 → Halo 的 MCP”生成连接密钥，填到 Halo 后台“插件 → TSL 众议院 → 设置”；再到“工具 → MCP 服务”里给密钥勾上这些工具。
- 插件把调用转给本站的 `/api/agent/`，那里只认连接密钥，并拒绝经过反向代理的请求（带 `X-Real-IP`）。
- 插件每分钟来问一次有哪些工具，加工具只用更新本站，但 Halo 里已有的密钥要手动勾上。Halo 只等工具 5 秒，所以查 Mojang 的时限是 3 秒。
- 编译（JDK 21、Gradle 9）：在该目录运行 `gradle build`。插件用反射读密钥的编号和名称，因为 MCP Server 没有公开它们；它改了内部结构时，同一主人的密钥之间就不再区分。

## 玩家改名

有 UUID 的成员每天按 UUID 向 Mojang 查一次当前 ID（每秒一人，被限流就停下，稍后接着查），改了名就自动更新，旧名记入曾用名。到没到时间看数据库里记的上次检查，不受服务器每天重启影响。管理台“改名”能看结果，也能马上检查。

- 新 ID 已被名单里另一席占用时，两边都不动，列在“需要处理”里。两人互换 ID 会一起更新。
- 曾用名按 UUID 存，删除后撤销、导入没有曾用名的旧文件都不会丢。
- 没有 UUID 的成员无法跟踪：在编辑框里点“在 NameMC 核对”，找到账号后填 UUID，再点“按 UUID 查现在的 ID”，保存时旧名自动记为曾用名。
- 不从 NameMC 抓数据：它用人机验证拦程序，也没有公开接口。它的当前 ID 本来就来自 Mojang。

## 账号与认领

访客用博客（Halo）账号登录，填自己的游戏 ID 认领成员，生效后可以自己改简介。

管理台“审核”里的“认领自动批准”默认开启：认领在席成员马上生效，标记为“自动批准”，发现冒认可以随时解除。程序无法证明对方是本人，所以下面几种仍然等管理员处理：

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

## 访客 IP

管理台按访客 IP 限制试密码（10 分钟 6 次）。域名走腾讯 EdgeOne，它用 `EO-Connecting-IP` 告诉源站访客的 IP，但不再公布自己的地址段，所以要靠密钥证明请求来自它：EdgeOne 控制台的规则引擎对 `tsl.asatorina.top` “修改 HTTP 回源请求头”，设置 `X-Tsl-Edge` 为密钥。反代认出密钥才采用这个 IP，否则按连接方的地址算。

密钥只在服务器的 `/opt/1panel/www/conf.d/tsl.asatorina.top.conf` 里，仓库的 `deploy/tsl.asatorina.top.conf` 写作 `EDGE_SECRET`，重新安装这个文件时要替换。换密钥时两边一起改。

## 常用命令

设置或重置管理密码：

    ssh -t tyvps "docker exec -it repre-parliament node server/set-password.js"

这是主密码。给别人用的“协管密码”在管理台“设置”里建，每人一个，最多 10 个：能管日常内容，不能改密码、建密码和导入数据，收回后立刻登出。它们只存哈希，在 `parliament.db` 的 `helpers` 表，不进导出文件和 `backups/`。改主密码会让所有人重新登录，协管密码本身不变，站长的博客绑定和 agent 密钥失效。

更新线上（只有站长能做，在本目录运行）：

    npm run deploy
    npm run deploy -- --yes

第一条只列出从线上版本到 GitHub `main` 有哪些提交和文件，标出不是站长合并的提交，以及涉及权限和部署、要仔细看的文件。第二条先跑测试、备份数据库，再更新；新版本起不来会自动退回。要退回旧版本：`npm run deploy -- <提交号> --yes`。线上是哪个版本记在 `/opt/repre-parliament/REVISION`，备份在 `/opt/repre-parliament-backups`，留最近 10 份。

服务器的登录方式只在站长的电脑上，GitHub 里没有任何密钥，所以合并不会自动上线。

本地预览和测试（带假数据和假博客，见 [CONTRIBUTING.md](CONTRIBUTING.md)）：

    npm run dev
    npm test

`server/seed.json` 只在数据库为空时写入，之后的增删都在管理台里做。
