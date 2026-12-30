# Council Canvas 项目架构设计方案（Design Spec）

> **仓库**：`https://github.com/Ezrabin/council-canvas`（Public · MIT 协议）  
> **设计原则**：KISS（简洁可维护）、第一性原理、零额外 API 费用、100% 复用本机官方订阅且规避 OAuth 反代封号红线。

## 一、核心痛点与定位

面向使用 **Claude Code (`claude`)**、**OpenAI Codex (`codex`)** 与 **Google Antigravity (`agy`)** 的开发者，在写代码前讨论需求与架构时，免去跨窗口复制粘贴话术与人肉汇总画图的痛苦。

**核心形态**：单页左右分屏本地开源 Web 工作台：
- **左屏**：多 Agent 实时群聊/圆桌讨论流，支持独立对比、圆桌互怼（初评 → 挑刺 → 汇总）与自由 `@` 点名，实时展开查看思考/工具调用/流式输出过程；
- **右屏**：三方共享的实时画布（MVP 先落 **Draw.io** 专业架构/流程图，通过 `CanvasAdapter` 预留 **Excalidraw / Mermaid** 切换），支持执笔锁防冲突、流式变动高亮、时间轴版本回放/回滚、用户手拖同步以及一键导出 `.drawio` / PNG / SVG / `SPEC.md`。

## 二、核心技术约束

1. **运行环境**：Node.js >= 22，TypeScript 严格模式，零数据库（纯本地文件系统 `.council-canvas/` JSON + `.drawio` 持久化）。
2. **合规底线**：绝不抽取/转发任何 OAuth Token，绝不使用反代 API 网关；全部通过本机未修改官方 CLI 的只读结构化流式模式运行（`claude -p --output-format stream-json --verbose --permission-mode plan`、`codex exec --json --sandbox read-only -`、`agy -p --output-format stream-json --mode plan --sandbox`）。
3. **双保险共享画图通道**：
   - 主通道：内置轻量 stdio MCP Server（JSON-RPC 2.0），通过本地 HTTP API 连接主服务同一画布状态机，暴露 `canvas_read`、`canvas_update`、`canvas_list_versions`，彻底解决单进程多端口隔离问题；
   - 兜底通道：服务端流式解析器自动提取模型回复中的 ```` ```drawio-xml ```` 围栏块，校验后交由同一状态机落盘推送，确保任何 CLI 在严格沙箱下均可驱动画布。
4. **执笔锁（Scribe Lock）**：同一时刻仅允许 1 个指定执笔席位（默认 `claude`，界面可一键切换给 `codex` / `agy`）写入画布；其余席位只读审图并提出修改意见，杜绝并发覆盖。
5. **安全与鲁棒性**：XML 校验拒绝明显残缺输入并保留上一版；Draw.io iframe 严格校验 `event.origin`；WebSocket 断线自动重连；CLI 子进程具备超时控制与用户主动中断能力。
