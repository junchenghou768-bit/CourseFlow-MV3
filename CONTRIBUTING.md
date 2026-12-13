# 贡献给 CourseFlow-MV3

欢迎提交站点适配器、修复以及可复现的边界测试。适配器只使用经验证的页面 DOM、平台原生控件和媒体时钟。网页要求本人确认时，让用户在原页面完成。

## 提交新平台适配器

1. 复制 [adapters/_template/](./outputs/BUCT-Course-Player/adapters/_template/) 到 `outputs/BUCT-Course-Player/adapters/<id>/`。使用唯一 ID，确定具体域名、支持的 URL 路径和能唯一定位播放器的选择器。
2. 按 [适配器接口](./outputs/BUCT-Course-Player/adapters/interface.md) 实现 Worker 和页面入口。可参考 [北化示范适配器](./outputs/BUCT-Course-Player/adapters/buct/)。完成计数、普通提示和下一课入口需分别用真实网页结构核验。
3. 更新 [Manifest](./outputs/BUCT-Course-Player/manifest.json)、[Worker 入口](./outputs/BUCT-Course-Player/background.js) 和 [构建白名单](./scripts/build.cjs)。专属规则按域名和路由精确注册，通用模式继续逐站点启用。
4. 在 [work/](./work/) 增补小型 DOM 夹具和对应测试，并将新测试加入 [package.json](./package.json) 的测试命令。优先覆盖错页面、多个视频、原生暂停、未知对话、刷新重入及进度核验。使用虚构地址和记录作为夹具。

## 本地测试与构建

首次参与时，可以先 Fork，再用自己 Fork 的地址替换下列克隆地址。直接检出上游可使用以下命令。

```sh
git clone https://github.com/junchenghou768-bit/CourseFlow-MV3.git
cd CourseFlow-MV3
```

在仓库根目录运行测试和构建。

```sh
npm ci
npm test
npm run build
```

`npm test` 包含单元测试与 Worker 回归。`npm run build` 生成版本 ZIP 和 SHA-256 清单。运行时保持原生 JavaScript、HTML 和 CSS，`fflate` 用于构建。浏览器调试可按 [安装文档](./README.md#3-步安装与使用) 加载扩展目录。

## PR 验收清单

- [ ] 说明支持的站点、页面类型与授权范围。
- [ ] 列出已验证的页面结构、可复现步骤和仍待验证的边界。
- [ ] 附上全量测试与构建结果，保持原有适配器回归通过。
- [ ] 核对完成标记和通知来源。遇到本人验证时保留原网页处理流程。
- [ ] 共享的日志使用白名单脱敏导出。截图裁去账号、学号、原始查询串及 Webhook 配置。文档链接使用仓库相对路径。

项目采用 [MIT License](./LICENSE)。
