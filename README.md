English · [简体中文](README.zh-CN.md)

# Council Canvas

Bring Claude Code, Codex and Antigravity into one local workspace to debate a proposal and turn it into a shared Draw.io diagram.

Stop playing human clipboard between three terminals. Ask once, watch the agents review each other's assumptions, then edit the diagram yourself. The next round starts from the updated canvas.

## What you get

- **Direct access through local CLIs.** No separate paid API key is required. Council Canvas launches the official CLIs with your existing login, extracts no OAuth tokens and runs no model proxy. Claude uses plan mode, Codex uses a read-only sandbox and agy uses plan mode with sandboxing. These defaults limit workspace changes while the app can still save sessions and diagrams.
- **Live discussion on the left.** Expand the process drawer to inspect reasoning summaries, tool calls and results as each CLI emits them.
- **One live canvas on the right.** The MVP embeds Draw.io. A single designated agent (the *scribe*) can submit changes, preventing competing agents from overwriting each other. Edit by hand, highlight changed cells or step through the version timeline. Restoring a snapshot creates a new version and preserves the intervening history. Excalidraw and Mermaid have reserved adapter slots.
- **Files instead of a database.** Export the displayed diagram as `.drawio`, PNG or SVG in one click, or download `SPEC.md` for the session and latest canvas record.

Your CLI account terms, quotas and billing settings still apply. The app runs locally, but CLIs may send prompts and context to their providers. The embedded editor loads from `https://embed.diagrams.net` and receives diagram XML. Use a workspace and content you are comfortable sharing with those services.

## Quick start

Use Node.js **22 or newer** with npm. Install and sign in to at least one of `claude`, `codex` or `agy`. Make sure it runs from your terminal. The server checks `PATH` and `~/.local/bin` using `/usr/bin/which`.

1. Clone the repository.

   ```sh
   git clone https://github.com/Ezrabin/council-canvas.git
   cd council-canvas
   ```

2. Install dependencies.

   ```sh
   npm install
   ```

3. Start development mode and open [localhost:5173](http://localhost:5173).

   ```sh
   npm run dev
   ```

   To serve the built app at [127.0.0.1:4310](http://127.0.0.1:4310), use `npm run build && npm start` for step 3.

Choose an existing folder and an available scribe when creating a session. A blank path uses the server's launch directory. You can switch folders in the header while a discussion is idle. Use **+ 文件** to search and select files. Their relative paths are added to the prompt when you send it.

| Discussion mode | How it works |
| --- | --- |
| Roundtable (圆桌互怼) | Agents propose ideas in parallel, critique the proposals, then the scribe synthesizes a plan. |
| Independent (独立对比) | Compare parallel answers to the same question before sharing feedback. |
| Group chat (自由群聊) | Address `@claude`, `@codex`, `@agy` or `@all` to choose who replies. |

Try **“Draw the checkout flow from cart to payment. Show what happens if payment times out.”** Move a node in Draw.io, then ask the scribe to add a retry path. Select an earlier version to compare the two designs.

## Architecture

```mermaid
flowchart LR
  UI["React · Discussion + Draw.io"] <-->|HTTP / WebSocket| S["Node.js · Council"]
  S <-->|JSON streams| CLI["claude · codex · agy"]
  CLI -->|stdio| MCP["Canvas MCP"]
  MCP -->|HTTP| S
  S -->|Edits / MCP / XML| C["CanvasManager"]
  C -->|Versions| F[".council-canvas/"]
  S -->|Sessions| F
```

The data directory defaults to `~/.council-canvas`. Set `COUNCIL_DATA_DIR` to change it. It contains `sessions-index.json`, `sessions/<id>/session.json` and snapshots under `sessions/<id>/canvas/`. Older indexed sessions are copied here on their next save. Original files remain in place.

### Two ways to update the same diagram

1. **stdio MCP.** Claude and Codex receive a zero-dependency [MCP bridge](server/mcp/canvas-mcp.ts) at launch. Use `canvas_read` for the current XML and version, `canvas_list_versions` for history and `canvas_update` with complete uncompressed XML and a change summary to submit a revision.
2. **Fenced XML.** When MCP is unavailable, including the current agy integration, the scribe can return a complete uncompressed document in its final answer. Here is a minimal blank diagram showing the required format.

   ````text
   ```drawio-xml
   <mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>
   ```
   ````

Both paths go through the scribe check and canvas validation. The server broadcasts accepted versions to the editor. Manual edits flow back to the server and become context for the next discussion phase.

### Add a canvas engine

Implement [CanvasAdapter](server/canvas/adapter.ts) with default content, validation, normalization and changed-cell detection. Register it in [stubs.ts](server/canvas/stubs.ts) and extend [CanvasEngineId](shared/types.ts) for a new ID. Wire the editor and export controls into [CanvasPane](web/src/components/CanvasPane.tsx), then adapt the Draw.io-specific prompts, MCP payloads, file format and fence parser. Excalidraw and Mermaid are placeholders until those pieces are connected.

Run `npm run build && npm test` to type-check, build the web app and run the regression suite.

## License

[MIT](LICENSE) © 2026 Ezrabin
