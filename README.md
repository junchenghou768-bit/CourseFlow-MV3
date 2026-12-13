<h1 align="center">CourseFlow-MV3</h1>

<p align="center">高可靠、可扩展的 Chrome Manifest V3 通用网页课程连播框架，适用于高校网课与在职培训。</p>

<p align="center">
  <a href="https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3"><img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-2563eb?style=flat-square"></a>
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Runtime-Zero%20Dependencies-0891b2?style=flat-square">
  <a href="./package.json"><img alt="Tests 123+ Passing" src="https://img.shields.io/badge/Tests-123%2B%20Passing-15803d?style=flat-square"></a>
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-ca8a04?style=flat-square"></a>
</p>

<p align="center">
  <a href="#3-步安装与使用">安装</a> ·
  <a href="#通用模式与专属适配器">功能对比</a> ·
  <a href="#双层架构">架构</a> ·
  <a href="./CONTRIBUTING.md">贡献适配器</a>
</p>

CourseFlow-MV3 运行在 Chrome 内，使用原生 JavaScript、HTML 和 CSS。通用模式照看当前网页里的一个标准视频。北化专属适配器还能读取课程目录和平台完成标记，并在同一标签页内衔接下一门课。运行时依赖为零。构建工具 `fflate` 仅用于开发时生成 ZIP。

## 3 步安装与使用

1. **解压。** 从 [GitHub Releases](https://github.com/junchenghou768-bit/buct-course-player/releases) 下载 `CourseFlow-MV3-v10.0.0.zip`，或使用本地构建生成在 `dist/` 下的同名包。解压到固定目录。直接使用源码时，扩展目录为 [outputs/BUCT-Course-Player/](./outputs/BUCT-Course-Player/)。
2. **加载。** 在日常使用的 Chrome 中打开 `chrome://extensions/`，开启「开发者模式」，点「加载未打包的扩展程序」，选择直接包含 `manifest.json` 的目录。通过工具栏的拼图菜单固定 CourseFlow-MV3。 [Chrome 加载本地扩展说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
3. **启动。** 打开已登录的学习页。北化课程中心、精品课程目录或播放页可以直接点「启动」。其他 HTTP 或 HTTPS 课程页先点「为当前站点启用通用模式」，同意 Chrome 的单站点权限申请后再点「启动」。面板可以暂停、恢复、停止和切换静音。网页上的本人确认由本人在网页处理。 [Chrome 可选权限说明](https://developer.chrome.com/docs/extensions/reference/api/permissions)

**从 v9.0.0 升级时**，先停止任务，把新版文件解压到原加载目录，在扩展管理页点「重新加载」，再刷新课程页。沿用原目录可保留解包安装的扩展 ID、本地设置、日志和课程中心草稿。打开面板确认显示 `10.0.0`。 [Chrome 重新加载扩展说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#reload)

如需核对发布包，在 ZIP 所在目录运行 `Get-FileHash -LiteralPath ./CourseFlow-MV3-v10.0.0.zip -Algorithm SHA256`，将结果与同名 `.zip.sha256` 的第一列比对。

## 通用模式与专属适配器

| 能力 | 通用 HTML5 模式 | 专属适配器模式，以北化 BUCT 为例 |
| --- | --- | --- |
| 适用页面 | 单独授权的 HTTP 或 HTTPS 网页 | 北化课程中心、精品课程目录和播放页 |
| 控制范围 | 顶层页面里可唯一确认的标准视频 | 已核验的播放器、同源播放器框架和站点原生控件 |
| 播放和恢复 | 一键启动、暂停、自动静音、真实进度核验及有界自愈 | 共用核心媒体能力，支持平台原生断点续播 |
| 连续播放 | 观察当前视频，验证自然结束后提醒 | 按平台绿点和必读课件计数衔接分集、课件及课程 |
| 页面提示 | 遇到提示、遮挡或多个候选时暂停 | 仅操作结构与文案均匹配的普通提示，其余提示交给本人 |
| 课间休息 | 单视频任务 | 可按已核验完成的课程计数安排休息 |
| 通知与诊断 | 桌面通知、可选 HTTPS Webhook、脱敏诊断包 | 同一套告警与诊断，补充目录和课件状态 |

专属适配器优先。通用模式的目标是可见、可操作、来源明确的标准视频。跨域播放器、直播流或要求本人操作的页面可能停在「待处理」。学习站点授权与 Webhook 各自启用，Webhook 默认关闭。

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
        BUCT["北化 BUCT · 路由、目录与完成标记"]
        HTML5["通用 HTML5 · 唯一标准视频"]
        Router -->|专属优先| BUCT
        Router -->|通用模式已获授权| HTML5
    end

    BUCT -->|平台原生控件| Page["学习网页"]
    HTML5 -->|标准 video 元素| Page
    BUCT --> Media
    HTML5 --> Media
    Media -->|已核验的播放状态| Session
```

- **零侵入**。内容脚本在隔离环境里观察 DOM，通过页面原生控件或标准 `video` 接口操作。北化完成状态来自平台页面上的标记和计数。
- **乐观锁状态机**。后台串行提交会话，核对适配器、标签页、文档和版本号。延迟结束后重新核对操作目标，暂停或停止会取消待执行操作。
- **双样本真实时钟核验**。起播需要两个符合真实媒体时钟的进度增量，累计至少 0.38 秒。按钮响应和弹窗关闭后仍要核验播放。
- **60 秒看门狗**。在前台连续观察到媒体停滞后，先检查原生恢复条件，必要时刷新一次。保留用户主动暂停。
- **脱敏诊断包**。面板可导出版本、有限的异常快照和最近 160 条白名单日志。导出时清理 URL 查询串、凭据和疑似学号。Webhook 仅发送通用事件、提示和时间。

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

## 效果截图

以下位置预留给真实 Chrome 截图。建议用不含姓名、学号、账号头像、查询参数和 Webhook 地址的页面取景。

| 通用 HTML5 面板 | 北化适配器面板 | 异常与诊断 |
| --- | --- | --- |
| **截图占位** · 显示授权按钮、静音与播放进度。建议保存为 `docs/screenshots/generic-html5.png` | **截图占位** · 显示课程中心或目录、完成计数和当前课件。建议保存为 `docs/screenshots/buct-catalog.png` | **截图占位** · 显示「待处理」卡片及脱敏导出入口。建议保存为 `docs/screenshots/diagnostics.png` |

## 5 分钟适配你的学校或培训平台

1. 复制 [适配器模板](./outputs/BUCT-Course-Player/adapters/_template/) 到 `outputs/BUCT-Course-Player/adapters/<id>/`。填写唯一 ID、精确站点来源及已从真实页面核验的播放器选择器。
2. 参考 [适配器接口](./outputs/BUCT-Course-Player/adapters/interface.md) 和 [BUCT 示例](./outputs/BUCT-Course-Player/adapters/buct/)。先接入单课播放，再按平台的真实完成标记补齐跨课导航。
3. 配置清单与 Worker 的精确站点匹配，登记发布文件，补齐来源校验、播放器歧义和人机确认边界测试。运行下列命令并按 [贡献指南](./CONTRIBUTING.md) 提交 PR。

```sh
npm ci
npm test
npm run build
```

构建生成 `dist/CourseFlow-MV3-v10.0.0.zip` 和同名 SHA-256 校验清单。版本记录见 [CHANGELOG](./outputs/BUCT-Course-Player/CHANGELOG.md)，北化维护细节见 [扩展说明](./outputs/BUCT-Course-Player/README.md)。
