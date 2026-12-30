# Council Canvas 实施计划（Implementation Plan）

> **给执行代理（本地 Codex CLI）的指令**：请严格按阶段任务施工，保持代码简洁（KISS）、类型严格、模块化清晰、每阶段必须通过 TypeScript 类型检查与 Vitest 单测。

**目标（Goal）**：交付可运行的 MVP v0.1 —— 一体化左右分屏本地 Web 工作台，零 API Key 驱动本机 `claude` / `codex` / `agy` 官方 CLI 开展实时讨论，并共享操作同一张实时 Draw.io 架构画布（预留 Excalidraw / Mermaid 引擎接口）。

**架构（Architecture）**：单进程 Node 22 + TypeScript 服务端（HTTP + WebSocket + 文件系统存储 + 共享画布状态机 + 轻量 stdio MCP 桥接）配 Vite + React + Tailwind 左右分屏前端。

**技术栈（Tech Stack）**：Node 22、TypeScript 5、tsx、ws、Vitest、Vite 6、React 19、Tailwind CSS v4。

**规范（Spec）**：`docs/design-spec.md`

## 全局约束（Global Constraints）

- 所有外部 CLI 进程默认只读运行，绝不修改用户业务仓库文件。
- 禁止依赖任何云端 API Key 或 OAuth 逆向代理。
- 禁止引入数据库依赖；会话与画布快照统一存储在 `<workspace>/.council-canvas/sessions/<sessionId>/`。
- 前后端共享类型统一定义于 `shared/types.ts`，禁止重复定义漂移。
- 界面默认中文文案，视觉克制专业（暗/亮适配清晰，重点突出讨论过程流与画布高亮区）。

## 重点审查失效模式（Review Focus）

1. **残缺/非法的 Draw.io XML**：模型输出截断或含非法标签时，`DrawioAdapter.validate()` 必须拒绝覆盖当前版本并返回清晰错误提示，画布保持上一稳定版。
2. **非执笔席位尝试写画布**：`CanvasManager.update()` 必须拦截非当前 Scribe 的写操作（除非来源为 `'user'`），返回明确引导文案让其提出评审意见而非覆盖画布。
3. **CLI 混合脏输出 / 非 JSON 日志行**：`cli/parser.ts` 遇到 stderr 杂音、ANSI 颜色码或非 JSON 行时必须安全忽略或归类为 raw log，不得抛异常中断流式输出。
4. **单家 CLI 未安装或单席超时失败**：本机缺少某 CLI 或某席超时/崩溃时，其余席位必须继续完成讨论并在前端明确标出失败席位原因，不得拖垮整场圆桌。
5. **用户手动编辑 Draw.io 与模型更新竞态**：用户在画布手改产生新版本后，最新 XML 必须自动同步进入下一轮 Prompt 上下文；Draw.io `postMessage` 必须校验消息来源白名单。

---

## 分阶段任务分解（供逐阶段下发给 Codex 执行）

### Phase 1：项目脚手架、共享类型与三方 CLI 驱动层
**产出文件**：
- `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`
- `shared/types.ts`（`AgentId`, `DiscussionMode`, `ProcessEvent`, `ChatMessage`, `CanvasEngineId`, `CanvasVersion`, `SessionState`, `WsServerEvent`, `WsClientCommand`）
- `server/cli/detect.ts`（探测本机 `claude` / `codex` / `agy` 路径与版本）
- `server/cli/parser.ts`（解析三家 CLI 的 NDJSON 流式思考/工具调用/文本/session_id + 提取 ```` ```drawio-xml ```` 围栏）
- `server/cli/runner.ts`（只读子进程执行器，支持 `AbortSignal`、超时、stdout/stderr 实时事件回调、resume 恢复、动态挂载 MCP 参数）
- `tests/cli-parser.test.ts`

**验收标准**：`npm run typecheck && npx vitest run tests/cli-parser.test.ts` 全部通过。

---

### Phase 2：共享画布状态机（Draw.io + 双引擎预留）、内置共享 MCP 与圆桌编排器
**产出文件**：
- `server/canvas/adapter.ts`（`CanvasAdapter` 统一抽象接口）
- `server/canvas/drawio.ts`（`DrawioAdapter`：默认空白图、XML 合法性校验、基于 `mxCell id` 的新增/修改节点 Diff、高亮样式注入与还原）
- `server/canvas/stubs.ts`（`ExcalidrawAdapter` 与 `MermaidAdapter` 扩展预留实现）
- `server/canvas/manager.ts`（`CanvasManager`：执笔锁校验、版本快照递增、回滚、文件持久化）
- `server/storage.ts`（会话目录读写、历史会话列表、`SPEC.md` 导出生成）
- `server/mcp/canvas-mcp.ts`（零外部 SDK 依赖的标准 JSON-RPC 2.0 stdio MCP Server，通过 `COUNCIL_API_URL` + `COUNCIL_SESSION_ID` + `COUNCIL_AGENT_ID` 回调主服务，提供 `canvas_read` / `canvas_update` / `canvas_list_versions`）
- `server/orchestrator/council.ts`（支持 `independent` 独立并发对比、`roundtable` 初评→互看挑刺→执笔汇总、`chat` 自由 `@all/@claude/@codex/@agy` 群聊；支持注入最新画布 XML 与执笔身份指令；支持自动提取兜底 ```` ```drawio-xml ```` 更新画布）
- `server/index.ts`（HTTP REST API + WebSocket 实时广播 + 会话管理 + 画布 MCP 内部回调端点 + 前端静态资源托管）
- `tests/drawio-adapter.test.ts`, `tests/canvas-manager.test.ts`, `tests/council-orchestrator.test.ts`

**验收标准**：`npm run typecheck && npm test` 全部通过，服务端可正常启动并响应 `/api/health`、`/api/providers`、`/api/sessions`。

---

### Phase 3：一体化左右分屏前端界面与 Draw.io 实时互动
**产出文件**：
- `web/index.html`, `web/vite.config.ts`, `web/src/main.tsx`, `web/src/styles.css`
- `web/src/hooks/useCouncilWs.ts`（WebSocket 连接、自动重连、流式事件聚合、会话/画布状态管理）
- `web/src/components/DiscussionPane.tsx`（顶部模式切换、执笔席位选择器、消息流、每个 Agent 发言气泡内嵌可折叠的**实时思考/工具调用/原始流过程抽屉**、席位状态灯、`@` 快捷插入输入框与停止按钮）
- `web/src/components/DrawioEmbed.tsx`（官方 `embed.diagrams.net/?embed=1&proto=json&spin=1&libraries=1` iframe 封装，校验 `origin`，支持加载 XML、变动节点视觉提示、监听用户手改自动回传新版本、导出 PNG/SVG）
- `web/src/components/CanvasPane.tsx`（引擎切换栏 `Draw.io` + `Excalidraw (预留)` / `Mermaid (预留)`、嵌入 `DrawioEmbed`、底部版本时间轴、变动节点徽章、一键回滚、导出 `.drawio` / PNG / `SPEC.md`）
- `web/src/App.tsx`（响应式左右分屏主框架 + 拖拽调宽 + 新建/切换会话 + 本机 CLI 状态指示条）

**验收标准**：`npm run build && npm test` 全绿；端到端实跑启动服务端与前端页面验证无控制台错误，并完成实机 CLI 联调。

---

### Phase 4：中英文 README 与开源发布收尾
**产出文件**：
- `README.md` 与 `README.zh-CN.md`（清晰展示痛点定位、零 API 合规说明、架构图、快速启动命令与扩展引擎说明）
- 审阅全部 `git diff`，清理临时文件，推送至 `https://github.com/Ezrabin/council-canvas`。
