[English](README.md) · 简体中文

# Council Canvas

把 Claude Code、Codex 和 Antigravity 请到同一个本地工作区，让三方讨论方案，共同维护一张 Draw.io 架构图。

告别在三个终端之间充当“人肉剪贴板”。提一次需求，就能看到各方如何质疑彼此的假设。你也可以直接动手改图，下一轮讨论会从更新后的画布开始。

## 核心特性

- **本机官方 CLI 直连，无需另购付费 API。** 复用官方 CLI 的登录和订阅，不提取 OAuth Token，不经过模型反代网关。默认按只读方式讨论，Claude 使用计划模式，Codex 使用只读沙箱，agy 同时启用计划模式和沙箱。应用仍会保存会话和画布文件。
- **左屏实时讨论。** 展开过程抽屉，实时查看各 CLI 实际输出的思考摘要、工具调用和执行结果。
- **右屏共享实时画布。** MVP 内置 Draw.io。执笔锁只允许当前指定的一名 AI 提交改图，防止三方并发覆盖。你可以手动改图、高亮变更节点，沿版本时间轴逐版回看。回滚会创建新版本，保留中间历史。已为 Excalidraw 和 Mermaid 预留适配器接口。
- **零数据库，纯文件落盘。** 一键导出当前显示的 `.drawio`、PNG 或 SVG，也可以下载包含会话内容和最新画布记录的 `SPEC.md`。

使用时仍须遵守各服务的账号和订阅条款，用量及费用取决于 CLI 的配置。本地运行期间，CLI 可能向服务商发送提示词和上下文。内嵌编辑器从 `https://embed.diagrams.net` 加载并接收图表 XML。请只使用适合与这些服务共享的工作区和内容。

## 三步启动

准备 Node.js **22 或更高版本**和 npm。本机至少安装并登录 `claude`、`codex`、`agy` 其中之一，确认能在终端运行。服务端通过 `/usr/bin/which` 在 `PATH` 和 `~/.local/bin` 中查找命令。

1. 克隆仓库。

   ```sh
   git clone https://github.com/Ezrabin/council-canvas.git
   cd council-canvas
   ```

2. 安装依赖。

   ```sh
   npm install
   ```

3. 启动开发服务，打开 [localhost:5173](http://localhost:5173)。

   ```sh
   npm run dev
   ```

   如需运行构建版，第三步执行 `npm run build && npm start`，打开 [127.0.0.1:4310](http://127.0.0.1:4310)。

创建会话时，选择已有文件夹并指定可用的 CLI 担任执笔人。路径留空时使用服务启动目录。讨论停止后，可通过顶栏的文件夹按钮切换工作区。点击 **+ 文件** 搜索并多选文件，发送时会将相对路径加入提示词。

| 讨论模式 | 工作方式 |
| --- | --- |
| 圆桌互怼 | 各方并行提案、互相审查，最后由执笔人汇总方案。 |
| 独立对比 | 各方并行回答同一个问题，方便先比较原始方案，再交换意见。 |
| 自由群聊 | 用 `@claude`、`@codex`、`@agy` 或 `@all` 指定谁来回应。 |

第一次可以试试 **“画出从购物车到付款的结账流程，标出支付超时后的处理分支。”** 在 Draw.io 里拖动一个节点，再请执笔人补上重试路径。点击历史版本，就能对照两次设计。

## 架构

```mermaid
flowchart LR
  UI["React · 讨论区 + Draw.io"] <-->|HTTP / WebSocket| S["Node.js · 讨论调度"]
  S <-->|JSON 事件流| CLI["claude · codex · agy"]
  CLI -->|stdio| MCP["画布 MCP"]
  MCP -->|HTTP| S
  S -->|手改 / MCP / XML| C["CanvasManager"]
  C -->|画布版本| F[".council-canvas/"]
  S -->|会话| F
```

数据目录默认为 `~/.council-canvas`，可通过 `COUNCIL_DATA_DIR` 更改。索引为 `sessions-index.json`，会话保存在 `sessions/<id>/session.json`，画布快照保存在 `sessions/<id>/canvas/`。旧索引中的会话会在下次保存时复制到数据目录，原文件仍保留。

### 共享画图的双保险

1. **stdio MCP。** 启动 Claude 和 Codex 时自动接入[零依赖 MCP 桥接程序](server/mcp/canvas-mcp.ts)。用 `canvas_read` 读取当前 XML 和版本，用 `canvas_list_versions` 查看历史。执笔人调用 `canvas_update` 提交完整、未压缩的 XML 和变更说明。
2. **XML 围栏兜底。** MCP 不可用时，执笔人可在最终回复中用围栏返回完整、未压缩的图表。agy 当前使用这条路径。下面用最小空白图展示格式。

   ````text
   ```drawio-xml
   <mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>
   ```
   ````

两条路径都要校验执笔权限和画布内容。提交通过后，服务端将新版本推送到编辑器。你在编辑器里的手动修改也会同步回服务端，供下一阶段讨论使用。

### 扩展画布引擎

实现 [CanvasAdapter](server/canvas/adapter.ts)，提供默认内容、格式校验、规范化和节点差异计算。在 [stubs.ts](server/canvas/stubs.ts) 注册适配器，新增引擎 ID 时同步扩展 [CanvasEngineId](shared/types.ts)。在 [CanvasPane](web/src/components/CanvasPane.tsx) 接入编辑器和导出控件，再适配目前专用于 Draw.io 的提示词、MCP 参数、存储格式和围栏解析。Excalidraw 和 Mermaid 目前仅预留接口。

执行 `npm run build && npm test` 可完成类型检查、前端构建和回归测试。

## 许可证

[MIT](LICENSE) © 2026 Ezrabin
