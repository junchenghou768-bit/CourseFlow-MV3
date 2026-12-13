# CourseFlow 适配器接口

扩展在隔离的内容脚本环境中读取页面。Worker 保存任务，按适配器、标签页、文档和版本号核对消息。适配器提供页面识别、任务范围与原生控件，核心提供真实进度核验、看门狗、延迟、通知和日志。

## 添加专属适配器

1. 将 `_template/` 复制为 `adapters/<id>/`，填写站点的真实来源与经验证的页面结构。使用唯一的适配器 ID 和隔离的全局名称。
2. 在 `manifest.json` 为该站点添加精确的匹配规则，并按“共享核心 → 站点模块 → 页面入口”的顺序列出脚本。在 `background.js` 加载 Worker 适配器，将其作为 `additionalAdapters` 传入核心，并将专属域名加入 `reservedOrigins`。同源的实际适配页面优先命中专属适配器，域名内的其他页面也保留给该适配器。
3. 把确需运行的文件加入 `scripts/build.cjs` 的发布白名单。保留原来的回归测试，另补充错来源、错课程、多个候选播放器、未知提示和暂停期间延迟操作的测试。

## Worker 描述对象

| 成员 | 用途 |
| --- | --- |
| `id`、`origin`、`title` | 唯一标识、精确站点来源、通知显示名 |
| `readRoute(url)` | 返回受支持页面的稳定身份和页面类型，域名、路径或身份不明时返回 `null` |
| `navigation.ownsScope(state, route)` | 证实目标页面属于现有任务。刷新可换文档 ID，页面身份仍须相同 |
| `navigation.scopeForUpdate(current, route, message)` | 保存适配器自身的任务范围。跨课时先核对可信 DOM 标记和原生目标链接 |
| `navigation.completedCourse(current, next, route)` | 返回 `true` 或 `false` 表示已核验一门课程、并分别说明有无下一门。没有完成证据时返回 `null` |
| `navigation.pageKey(route)`、`navigation.createDraft(state)` | 为支持目录统计或草稿的适配器提供稳定键和最小恢复记录 |
| `supportsMute`、`supportsBreakSkip`、`getDraft`、`clearDraft`、`resetSkips` | 按适配器能力配置。单视频适配器可关闭课间休息和目录能力 |
| `finishedAlert` | 可选的告警事件类型。通用模式使用 `videoFinished`，只表示该媒体自然播放结束 |

## 页面控制

- 用 `attach` 获取已有会话。用户启动后发送 `start`，后续用 `save` 携带 Worker 最近返回的 `revision`。用户暂停或停止时，先取消尚未执行的计时和点击。
- 核验同一媒体来源，并在每次原生操作前重查当前任务、文档可见性和控件。可使用 `courseFlowSampleProgress` 与 `courseFlowMedia.confirmed` 验证连续增量。
- 页面未知提示、多个无法区分的媒体、来源变化和本人操作请求都进入待处理。识别平台普通通知需要专属结构、文案和按钮证据。禁止修改站点脚本、写入播放时间、伪造完成、使用合成事件冒充本人输入或处理身份验证。
- 用 `courseFlowDiagnostics.create` 提供扩展内写死的文案与字段白名单。日志不传入完整页面路径的查询参数、媒体地址、网页内容、Cookie 或 Token。
- `_template/` 只供开发者复制阅读。它没有默认站点权限，不随扩展打包。
