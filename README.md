<h1 align="center">CourseFlow-MV3</h1>

<p align="center"><strong>Zero-dependency Chrome MV3 engine for unattended HTML5 media playback, stall self-healing, and extensible site automation.</strong></p>

<p align="center">零依赖 Chrome MV3 无人值守 HTML5 媒体编排与自愈引擎</p>

<p align="center">
  <a href="https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3"><img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-2563eb?style=flat-square"></a>
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Runtime-Zero%20Dependencies-0891b2?style=flat-square">
  <a href="./package.json"><img alt="123 Tests Passing" src="https://img.shields.io/badge/Tests-123%20Passing-15803d?style=flat-square"></a>
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-ca8a04?style=flat-square"></a>
</p>

<p align="center">
  <a href="#3-步安装与使用">安装</a> ·
  <a href="#典型应用场景use-cases">应用场景</a> ·
  <a href="#通用模式与专属适配器">模式对比</a> ·
  <a href="#双层架构">架构</a> ·
  <a href="./CONTRIBUTING.md">贡献适配器</a>
</p>

CourseFlow-MV3 可以在已授权网页上静音播放标准 HTML5 视频、核验真实进度、尝试恢复卡死并在自然播完后发出提醒。开发者可复用同一套核心，通过站点适配器接入视频列表、课程目录和多页业务流程。扩展使用原生 JavaScript、HTML 和 CSS，运行时零第三方依赖。

## 典型应用场景（Use Cases）

| 场景 | 用法 |
| --- | --- |
| **在线课程与企业、体制内培训** | 在 MOOC 慕课、高校网课、自建 LMS、在职培训或长视频技术教程中，对符合条件的网页视频启用自动静音、真实进度核验和播完提醒。 |
| **数字标牌与展厅大屏（Kiosk & Digital Signage）** | 在前台展示单个标准视频时，用 60 秒真实时钟看门狗检测持续缓冲或停滞，先尝试恢复播放，必要时刷新展示页一次。 |
| **长时直播回放与线上会议录像** | 跟踪可自然结束的录播视频，核验结束后发送桌面通知，或向已授权的 HTTPS Webhook 推送事件。 |
| **Chrome MV3 架构参考（Reference Boilerplate）** | 复用原生 JS 实现的会话持久化、跨标签页互斥、按站点授权，以及基于 Node.js 内置 `node:vm` 的隔离测试夹具。 |

## 3 步安装与使用

1. **下载并解压。** 在 GitHub Releases 下载 `CourseFlow-MV3-v10.0.0.zip`，解压到固定目录。[下载发布包](https://github.com/junchenghou768-bit/CourseFlow-MV3/releases/latest)
2. **加载到 Chrome。** 打开 `chrome://extensions/`，开启「开发者模式」，点「加载未打包的扩展程序」，选择直接包含 `manifest.json` 的目录。可通过工具栏的拼图菜单固定扩展。[Chrome 加载本地扩展说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
3. **授权并启动。** 打开含视频的 HTTP 或 HTTPS 页面，点工具栏图标，再点「为当前站点启用通用模式」。同意站点权限后点「启动」。匹配已内置的专属适配器时，可直接点「启动」。[Chrome 可选权限说明](https://developer.chrome.com/docs/extensions/reference/api/permissions)

**从 v9.0.0 升级时**，先停止任务，把新版文件解压到原加载目录，在扩展管理页点「重新加载」，再刷新课程页。沿用原目录可保留解包安装的扩展 ID、本地设置、日志和课程中心草稿。打开面板确认显示 `10.0.0`。 [Chrome 重新加载扩展说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#reload)

如需核对发布包，在 ZIP 所在目录运行 `Get-FileHash -LiteralPath ./CourseFlow-MV3-v10.0.0.zip -Algorithm SHA256`，将结果与同名 `.zip.sha256` 的第一列比对。

## 通用模式与专属适配器

| 能力 | 通用 HTML5 模式 | 专属适配器模式 |
| --- | --- | --- |
| 适用页面 | 用户逐站点授权的 HTTP 或 HTTPS 网页 | 适配器已登记并验证的站点路由 |
| 播放目标 | 顶层网页可唯一识别的标准 `<video>` | 已验证的播放器、同源框架和站点原生控件 |
| 播放与恢复 | 静音、媒体时钟核验、有界自愈 | 共用核心媒体能力，可接入站点原生断点续播 |
| 播完后 | 核验自然结束并发出提醒 | 可读取平台完成标记，继续分集、课件或课程 |
| 页面提示 | 提示、遮挡或视频目标不明确时暂停 | 可识别已验证的普通播放提示，等待用户处理本人验证 |

通用模式要求顶层网页有一个可见、可操作、来源明确的标准视频，并在前台观察停滞。跨域嵌入播放器、实时直播和要求本人操作的页面可能进入「待处理」。遇到验证时，请在原网页完成提示后再恢复。站点访问与 Webhook 的授权各自独立，Webhook 默认关闭。

## 双层架构

```mermaid
flowchart TD
    Popup["Chrome 工具栏面板"] --> Worker["MV3 Service Worker"]
    Worker --> Session
    Worker --> Router

    subgraph Core["core/ · 通用引擎"]
        Session["会话状态、文档身份与版本号"]
        Media["真实媒体时钟、静音与 60 秒看门狗"]
        Reports["桌面通知、可选 Webhook 与脱敏诊断"]
        Session --> Reports
    end

    subgraph Adapters["adapters/ · 站点适配器"]
        Router{"匹配站点与授权"}
        HTML5["通用 HTML5 · 唯一标准视频"]
        Site["专属适配器 · 路由、目录与完成标记"]
        Router -->|专属优先| Site
        Router -->|通用模式已获授权| HTML5
    end

    Site -->|平台原生控件| Page["视频或课程网页"]
    HTML5 -->|标准 video 元素| Page
    Site --> Media
    HTML5 --> Media
    Media -->|已核验的播放状态| Session
```

### 核心工程亮点

- **乐观锁串行状态机**。Service Worker 将会话保存到 `chrome.storage.local`，唤醒后可重新读取。操作前核对适配器、标签页、文档和会话版本，拒绝过期操作，并保持单标签页任务互斥。
- **双样本真实媒体时钟核验**。起播需要两个与实际时间和播放速率相符的 `currentTime` 增量，累计至少 0.38 秒。点击原生控件后仍会核验播放。
- **60 秒停滞自愈看门狗**。播放页在前台每 15 秒采样，连续观察到 60 秒无推进后尝试恢复，必要时刷新一次。恢复失败会进入「待处理」，用户主动暂停会停止计时。
- **零侵入原生 DOM 交互**。内容脚本在隔离环境里观察 DOM，通过网页原生控件或标准 `video` 接口操作。通用模式按站点申请权限，专属适配器从页面读取平台状态。
- **白名单脱敏诊断包**。导出包含版本、有限的异常快照和最多 160 条日志，并清理 URL 查询串、凭据及疑似个人编号。Webhook 仅发送通用事件、提示和时间。
- **123 项本地回归与独立 Worker 回归**。以 Node.js 内置测试运行器执行，使用 `node:vm` 和模拟浏览器 API 验证状态竞争、权限隔离、媒体进度和故障恢复。[测试命令](./package.json)

<details>
<summary>查看任务状态流转</summary>

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running: 启动
    Running --> Paused: 用户暂停
    Paused --> Running: 用户恢复
    Running --> Blocked: 目标不明确或恢复失败
    Blocked --> Running: 处理提示后重试
    Running --> Finished: 核验自然结束或任务范围完成
    Running --> Stopped: 用户停止
    Paused --> Stopped: 用户停止
    Blocked --> Stopped: 用户停止
    Stopped --> Running: 重新启动
    Finished --> Running: 启动新任务
```

</details>

## 内置示范适配器（Reference Adapter）

北化示范适配器展示如何基于 `core/` 扩展复杂多页业务流。它识别站点路由、课程中心、目录和普通播放提示，从页面核验分集完成标记和必读课件计数，再通过原生入口衔接下一项。接入新平台时，可参考它对路由、页面交互和完成状态核验的拆分。[示范适配器 `adapters/buct/`](./outputs/BUCT-Course-Player/adapters/buct/) · [适配器维护说明](./outputs/BUCT-Course-Player/README.md)

## 效果截图

以下位置预留给真实 Chrome 截图。建议用不含姓名、学号、账号头像、查询参数和 Webhook 地址的页面取景。

| 通用 HTML5 面板 | 专属适配器面板 | 异常与诊断 |
| --- | --- | --- |
| **截图占位** · 显示授权按钮、静音与播放进度。建议保存为 `docs/screenshots/generic-html5.png` | **截图占位** · 显示课程中心或目录、完成计数和当前课件。建议保存为 `docs/screenshots/reference-adapter.png` | **截图占位** · 显示「待处理」卡片及脱敏导出入口。建议保存为 `docs/screenshots/diagnostics.png` |

## 5 分钟开始适配你的站点

1. 复制 [适配器模板](./outputs/BUCT-Course-Player/adapters/_template/) 到 `outputs/BUCT-Course-Player/adapters/<id>/`。填写唯一 ID、精确站点来源及已从真实页面核验的播放器选择器。
2. 按接口接入单课播放，再根据平台的真实完成标记补齐跨课导航。[适配器接口](./outputs/BUCT-Course-Player/adapters/interface.md)
3. 配置 Manifest 与 Worker 的精确站点匹配，登记发布文件，补齐来源校验、播放器歧义和人机确认边界测试。运行下列命令并按贡献指南提交 PR。[贡献指南](./CONTRIBUTING.md)

```sh
npm ci
npm test
npm run build
```

构建生成 `dist/CourseFlow-MV3-v10.0.0.zip` 和同名 SHA-256 校验清单。`fflate` 仅用于开发构建。直接调试源码时，在 Chrome 加载包含 `manifest.json` 的扩展目录。[扩展源码](./outputs/BUCT-Course-Player/) · [版本记录](./outputs/BUCT-Course-Player/CHANGELOG.md)
