# BiliSpace 复刻机

[![GitHub](https://img.shields.io/badge/GitHub-xing--e%2Fbili--space--clone-181717?logo=github)](https://github.com/xing-e/bili-space-clone)

把一个 B 站个人主页抓取成一个**可离线浏览、可点击交互的本地镜像**。

扫码登录 B 站账号 → 输入目标 UID → 选择是否缓存视频 → 程序抓取资料、投稿、动态、专栏、合集、评论、弹幕和图片 → 生成一个双击 `index.html` 就能打开的空间镜像。

> 仅用于个人学习、备份与离线阅读。请遵守 B 站用户协议与内容版权，不要二次分发他人作品。

## 预览

控制台：扫码登录、UID 输入、缓存选项、实时进度与已保存镜像。

![控制台](docs/screenshot-landing.png)

离线镜像主页：资料、投稿、动态、专栏与合集。

![离线镜像主页](docs/screenshot-home.png)

视频播放页：已缓存视频 + 弹幕。

![视频播放页](docs/screenshot-player.png)

动态详情与评论区：

![动态详情](docs/screenshot-dynamic-modal.png)

## 功能

- **扫码登录**：使用 B 站 App 扫描二维码登录，Cookie 只保存在本机 `data/session.json`。
- **UID 抓取**：输入 `space.bilibili.com/<UID>` 中的 UID，抓取该账号公开的主页内容。
- **主页复刻**：头图、头像、昵称、签名、等级、大会员、认证、关注/粉丝/获赞/播放数据、标签、直播间卡片、公告。
- **投稿**：全部投稿列表、标题、封面、简介、时长、播放/弹幕/点赞/投币/收藏/分享数据、标签、分 P 信息。
- **动态**：图文、视频动态、转发、专栏动态、直播动态、话题、置顶、原动态卡片。充电专属动态在列表缺少文字或图片时会额外读取动态详情，合并补全文字与图片。
- **动态视频补抓**：动态卡片中出现、但不在投稿列表里的视频（如 5 月 31 日的动态视频、充电视频、合作视频）也会按作者校验后补抓并缓存。镜像会记录 `uploadBvids` 和每个视频的 `source`（`upload` / `dynamic`），供动态筛选区分“投稿”和“动态（视频）”。
- **评论**：视频/动态/专栏评论区，包含置顶评论、子评论、表情图片、评论图片、点赞数。
- **专栏**：专栏列表、封面、摘要、正文段落与图片（正文来自页面 SSR，失败时保留摘要）。
- **合集/视频列表**：公开的合集与系列列表及其中的稿件。
- **视频缓存（可选）**：
  - 缓存：下载视频与弹幕，离线可播放；有 ffmpeg 时使用 DASH 合并（支持更高画质），否则回退到渐进式 MP4。
  - 不缓存：仍然可以点击视频，播放页只显示**该视频第一帧的截图**，不可播放。
- **视频画质标注**：视频详情在 BV 号后显示实际画质（如 1080P）；列表卡片在可用时也显示画质，未缓存视频显示“未缓存（仅首帧）”。
- **离线交互**：标签页、搜索、排序、动态筛选、图片灯箱、视频分 P、评论展开、弹幕开关、关注/点赞/评论表单。动态筛选把“视频”细分为“投稿”和“动态（视频）”，把“图文”拆为“图文”和“文字”，与“转发”“视频”并列；另有“充电”筛选，可单独查看充电专属动态和充电视频。顶部新增全局搜索框，可按标题、简介、动态正文、标签、专栏正文、合集名称搜索，多个关键词用空格分隔；匹配文字会高亮，点击结果可打开对应详情。
- **纯静态离线镜像**：所有图片、视频、弹幕、评论和页面脚本都在镜像目录内，直接打开 `index.html` 即可，不依赖服务器和网络。
- **ZIP 下载 / 导入**：可把整个离线镜像打包下载；也可以把之前导出的 ZIP 重新导入，恢复到“已保存的镜像”。导入会校验 ZIP 路径、`meta.json`、`data.js` 与 `index.html`，并自动处理同名 UID 的覆盖确认。
- **继续复刻（增量更新）**：已保存的镜像卡片上新增“继续复刻”。保留已有视频/图片/评论，只补抓缺失的评论、动态、动态视频和新增投稿；视频文件默认复用，不会重复下载。
- **启动器托盘图标**：Windows 启动器使用自定义粉白 `b` 图标，托盘、任务栏和 exe 文件图标保持一致；托盘菜单可打开主页或退出。
- **多任务并发**：可同时运行多个不同 UID 的复刻/继续复刻任务；默认最多同时 2 个，超出自动排队；同一 UID 不会重复启动。任务面板分别显示每个任务的进度、日志、取消和边抓边看；已完成和已取消的任务默认折叠，点击“已完成 / 已取消”可展开查看。
- **边抓边看**：全量复刻和继续复刻期间都会边写边更新，任务面板为每个运行中的任务提供“边抓边看”链接；打开后刷新页面即可看到最新抓取内容。
- **本地互动**：关注、点赞、评论等按钮只修改本机浏览器内的状态，不会回写 B 站。

## 下载 Windows 一键启动版

已发布 Windows 可执行版，无需安装 Node.js（v1.0.9 修复任务日志滚动回顶并更新启动器托盘图标，同时保留全量复刻边抓边看、画质标注、任务折叠、多任务并发、1080P 默认与最高画质）：

- 发布页：[v1.0.9](https://github.com/xing-e/bili-space-clone/releases/tag/v1.0.9)
- 下载文件：`BiliSpaceClone-Windows-x64-v1.0.9.zip`（约 70 MB）

解压后双击 `BiliSpaceClone.exe`，程序会在后台启动本地服务并自动打开浏览器；右下角托盘图标可重新打开主页或退出。程序包内置 Node.js 运行时、全部依赖和 ffmpeg，**不包含任何账号 Cookie、登录会话、镜像数据或缓存**。详细说明见程序包内的 `使用说明.txt`。

> Windows SmartScreen 可能提示程序未签名，选择“更多信息 → 仍要运行”即可。源码和构建脚本都在本仓库中，也可以按下面的步骤用 npm 直接运行。

## 快速开始

环境要求：Node.js 20+（推荐 24）、npm。Windows / Linux / macOS 均可。

```bash
npm install
npm start
```

打开 <http://127.0.0.1:43110>。

1. 使用 B 站 App 扫码登录。
2. 输入目标 UID，例如 `3546834857363876`。
3. 按需选择：
   - 是否缓存视频；
   - 视频画质（默认 1080P；可选 480P / 720P / 1080P / 最高，选择“最高”时会为每个视频自动取最高可用画质）；
   - 评论缓存方式与每条内容的评论上限（`0` 表示不限）；
   - 是否包含动态、专栏、合集。
4. 点击“开始复刻”，等待进度完成。
5. 点击“打开离线镜像”，或直接打开 `data/mirrors/<UID>/index.html`。

> 首次运行需要联网安装依赖。运行时的抓取需要联网；生成镜像后浏览不需要联网。

### 关于 ffmpeg

`@ffmpeg-installer/ffmpeg` 会随 npm 依赖提供当前平台的 ffmpeg 二进制。

- 可用时：视频使用 DASH 视频流 + 音频流下载后用 ffmpeg 合并为 MP4，画质通常更高。
- 不可用时：自动回退到渐进式 MP4（通常最高 720P），功能不受影响。
- 首帧截图不依赖 ffmpeg，使用 B 站 videoshot 雪碧图 + sharp 裁剪，速度很快。

### 游客模式

登录卡片底部有“以游客身份继续”。游客模式只抓取公开内容，B 站接口对未登录请求的风控更严格，可能返回空列表或 `-352`。**完整抓取建议登录。**

## 离线镜像

每个镜像位于 `data/mirrors/<UID>/`：

```text
data/mirrors/<UID>/
├─ index.html          # 离线入口
├─ data.js             # window.__SNAPSHOT__，包含全部结构化数据
├─ snapshot.json       # 同一份数据的 JSON 版本
├─ meta.json           # 主页列表用的摘要
├─ README.txt          # 镜像内说明
├─ styles.css
├─ app.js
├─ assets/             # 头像、封面、动态图片、评论头像、表情等
└─ media/
   └─ BVxxxx/
      ├─ <cid>-video.mp4      # 仅缓存视频时存在
      ├─ <cid>-frame.jpg      # 首帧截图（始终存在，失败时回退封面）
      └─ <cid>-danmaku.json   # 仅缓存视频时存在
```

直接双击 `index.html` 即可浏览。浏览器的 `localStorage` 在 `file://` 下可能被部分浏览器限制，此时本地互动只在当前页面会话内有效。

### 视频播放页

- **已缓存**：显示 `<video>` 播放器、离线画质标签、弹幕开关；弹幕按视频时间轴滚动。
- **未缓存**：显示首帧截图和“未缓存视频 · 仅保留该视频第一帧截图，无法播放”的遮罩；视频仍然可以从投稿列表点击进入详情。
- **分 P**：顶部出现分 P 标签，切换后切换对应的首帧/视频/弹幕。
- **评论**：视频详情底部显示缓存评论；可以发表“仅本机可见”的本地评论。

## 抓取范围与限制

- 只抓取**当前登录账号本来就能看到的内容**；私密、仅粉丝可见、充电专属、付费内容不会绕过权限。登录且有权查看时，充电专属动态会通过动态详情接口补全列表里缺失的文字和图片；动态中出现的充电视频/合作视频如果属于目标 UP 主，也会被补抓。
- 抓取顺序：先完成资料、投稿视频与首帧、动态、专栏和合集，最后统一下载弹幕和评论；这样评论限流或重试不会阻塞视频抓取进度。
- 动态列表接口在未登录/风控边缘会间歇性返回空列表。程序会重试同一分页；如果多次仍为空，会在日志里提示。
- 评论默认全量抓取（`评论上限 = 0`）。热门账号可能有数万条评论，耗时较长；可以设置上限或选择“仅热门评论”。
- 评论接口已从旧的 `/x/v2/reply` 切换到 Web 端当前的 `/x/v2/reply/wbi/main`（带 WBI 签名和 `pagination_str` 翻页）。旧接口在风控下会返回 `-412 request was banned`，新接口在登录状态下支持完整分页；**游客模式下 B 站只返回少量热门/最新评论**，这是接口侧限制，不是抓取失败。
- 评论请求遇到 `-412/-509` 时会指数退避并进入冷却（20s 起，最长 180s），重试耗尽后还会额外冷却 60s；可以通过 `BILI_REQUEST_GAP_MS` 调大基础间隔。短时间抓取大量评论仍可能触发 B 站限流，建议分批或稍后重试。
- 转发动态中的原动态、转发视频、他人投稿只保存卡片信息，不会缓存对方的视频文件。
- 合集/系列只抓取公开列表；私密收藏夹不会抓取。
- 直播只保存主页上的直播间卡片快照，不录制直播。
- 专栏正文优先从 `www.bilibili.com/read/cv<id>` 的 SSR 页面提取；如果页面结构变化，会保留摘要。
- B 站接口可能随时调整；如果某个阶段失败，任务日志会显示原因，其余内容仍会尽量生成。
- 所有离线互动只写入本机浏览器，不会对 B 站产生任何写操作。

## 继续复刻与实时查看

在“已保存的镜像”卡片上点击 **继续复刻**：

- 以现有 `snapshot.json` 为基础，保留已经缓存的视频、弹幕、图片和评论；
- 重新拉取投稿列表、动态列表和资料；弹幕和评论统一放到最后补抓，只对评论数大于已缓存数的条目补抓评论，也可以强制刷新；
- 动态列表里新出现的动态、充电专属动态、动态中未收录的视频都会补进镜像；
- 视频文件默认复用，只有新视频才下载；
- 抓取过程中会持续写入镜像的 `data.js`。全量复刻和继续复刻都会在任务面板显示 **边抓边看**，打开后刷新页面即可看到最新内容（页面右上角会有“实时镜像”提示）。
- 如果中途取消或失败，已经写入的内容仍然保留，不会破坏原镜像。

增量任务和全量任务共用同一套评论接口与风控退避；评论很多时建议把“评论上限”设小一些，或分批继续复刻。

## 导入 ZIP 恢复镜像

在控制台“已保存的镜像”右侧点击 **导入 ZIP**，选择之前导出的镜像 ZIP。程序会：

1. 把 ZIP 解压到临时目录，并拒绝绝对路径、`..`、符号链接等不安全条目；
2. 校验 `index.html`、`data.js`、`meta.json` 是否存在；
3. 从 `meta.json` 读取 UID，若同名镜像已存在会提示覆盖；
4. 原子替换旧镜像，并重新计算体积。

导入后的镜像和直接抓取生成的镜像完全一致，可立即“打开镜像”或再次下载 ZIP。ZIP 内文件可以在根目录，也可以统一放在一个顶层文件夹内。

也可以直接调用接口：

```bash
curl -X POST "http://127.0.0.1:43110/api/snapshots/import?overwrite=1" \n  -F "file=@bili-space-3546834857363876.zip;type=application/zip"
```

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `43110` | 本地服务端口 |
| `HOST` | `127.0.0.1` | 监听地址；默认只允许本机访问 |
| `BILI_REQUEST_GAP_MS` | `420` | 两次 B 站 API 请求之间的最小间隔，风控严格时可调大（如 `800`） |
| `MAX_CONCURRENT_JOBS` | `2` | 同时运行的复刻任务上限；超出的任务进入队列，可在任务面板单独取消 |

示例：

```bash
BILI_REQUEST_GAP_MS=800 npm start
```

## 项目结构

```text
server.js                 Express 本地服务、登录、任务、镜像列表、ZIP
src/
  bili.js                 B 站 API 客户端：Cookie、buvid、bili_ticket、WBI、重试
  crawl.js                全量抓取任务编排、评论缓存、进度、构建离线镜像
  resume.js               继续复刻：增量更新评论/动态/动态视频，边抓边写
  normalize.js            资料/视频/动态/评论/专栏/合集归一化
  media.js                视频/弹幕/首帧缓存（DASH + 渐进式回退）
  assets.js               图片资源本地化（按 URL 哈希去重）
  util.js                 通用工具
public/                   登录与抓取控制台
viewer/                   离线镜像的静态查看器（被复制进每个镜像）
scripts/                  开发用冒烟脚本与动态补充工具
test/                     单元测试
```

## 常用命令

```bash
npm start                 # 启动本地服务
npm test                  # 运行单元测试
npm run dev               # node --watch 启动（开发）
node scripts/merge-dynamics.mjs <UID> [cookieFile]
                          # 为已有镜像补充动态（不重新下载视频）
```

`merge-dynamics.mjs` 和 `fill-missing-comments.mjs` 默认读取 `data/browser-cookies.json`。如果只想刷新动态，可以在服务运行时使用，但要注意 B 站风控和请求间隔。

如果抓取被中断，`data/builds/<UID>-...` 里已经下载了 `assets/` 与 `media/`，但缺少 `data.js`，可以用下面的脚本从半成品构建目录恢复：

```bash
# 先在浏览器中抓取投稿列表（Node 直连被风控时使用）
node scripts/fetch-videolist-browser.mjs <UID>
# 再从半成品目录重建；COMMENT_LIMIT=0 表示评论不限量
COMMENT_LIMIT=0 node scripts/rebuild-from-build.mjs <UID> data/builds/<UID>-xxxx data/videolist.json
```

生成该文件（游客 Cookie 引导）：

```bash
node scripts/save-browser-cookies.mjs <UID>
```

它会用本机 Chrome 打开一次空间页，保存 `buvid3/buvid4/buvid_fp/bili_ticket` 等游客 Cookie。Linux/macOS 请用 `CHROME_PATH` 指向 Chrome 可执行文件。

## 开发说明

- 所有 B 站请求由 `src/bili.js` 统一处理：自动补 `buvid3/buvid4/b_nut`、生成 `bili_ticket`、WBI 签名、`-352/-412/-509` 重试。
- 抓取时图片下载有 8 并发限制，并写入本地 `assets/`；同一 URL 只下载一次。
- 视频下载优先 DASH（ffmpeg 可用时），失败自动回退渐进式 MP4。
- 动态列表空页重试逻辑：同一 `offset` 最多重试 12 次，以应对 B 站动态接口的间歇性空列表。
- 离线查看器没有构建步骤，直接使用浏览器原生 ES5+ 语法，`data.js` 通过 `<script>` 注入数据，避免 `file://` 下的 fetch/CORS 问题。
- 本地互动状态保存在 `localStorage` 的 `bili-space-clone:<UID>` 键下。

## 测试

```bash
npm test
```

覆盖 WBI 签名（与官方文档示例对照）、弹幕 XML 解析、评论归一化、专栏 SSR 正文提取、URL/时间/字节工具函数。

浏览器冒烟脚本位于 `scripts/`，需要本机 Chrome 和已启动的服务。例如：

```bash
node scripts/smoke-viewer.mjs       # 标签页、动态详情、视频详情
node scripts/smoke-player.mjs       # 视频播放与本地评论
node scripts/smoke-danmaku.mjs      # 弹幕时间轴与开关
node scripts/smoke-interactions.mjs # 关注、搜索、筛选、灯箱、评论点赞
node scripts/smoke-offline.mjs      # 直接用 file:// 打开离线镜像
node scripts/smoke-responsive.mjs   # 移动端布局
node scripts/smoke-progress.mjs     # 抓取进度 UI（使用 mock 任务）
node scripts/smoke-import.mjs       # ZIP 导入 UI
node scripts/smoke-resume.mjs       # 继续复刻、边抓边看、实时镜像提示
node scripts/smoke-charge.mjs       # 充电专属动态的文字与图片
node scripts/smoke-may31.mjs        # 动态视频（5 月 31 日）播放
```

（脚本里的 UID、端口和 Chrome 路径可按需修改。）

## 致谢与参考

- B 站接口字段和签名算法参考社区项目 [bilibili-API-collect](https://github.com/bilibili-plugins/bilibili-api-collect)。
- 视频/弹幕下载思路参考 [yutto](https://github.com/yutto-dev/yutto)、[BBDown](https://github.com/nilaoda/BBDown) 等开源工具。
- 本项目不包含任何上述项目的代码；仅参考公开接口与协议。

## License

MIT
