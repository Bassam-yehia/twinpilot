# TwinPilot Design Contract (`DESIGN.md`)

**Mode:** Operate (Everyday Single-Chat Desktop Assistant)  
**Platform:** Windows Electron Desktop Application  
**Tone:** Calm, normal, trustworthy desktop assistant — one unified conversation where Gemini thinks in the background and Antigravity works visibly through clean, plain-language steps.

## Color Budget (60 / 30 / 10)
- **60% Quiet Canvas**
  - Window titlebar frame: `#0E1012`
  - Main conversation canvas: `#121518`
- **30% Structural Surfaces & Dividers**
  - Elevated composer, drawers, hover surfaces: `#171B20`
  - Interactive inputs, user bubbles, buttons: `#1B2028` / `#1E232A`
  - Pressed / active neutral surface: `#252B34`
  - Crisp hairline borders: `#262C35` (1px solid)
- **10% Purposeful Accent & Semantic States**
  - Primary accent (Send button, focus ring, active control): `#3B82F6` (hover `#2563EB`)
  - Primary text: `#E6E9EE`
  - Secondary text: `#9AA4B2`
  - Muted helper text: `#7F8A9A` (maintain ≥ 4.5:1 on interactive labels)
  - Success / ready / added diff line: `#22C55E` (tinted bg `rgba(34,197,94,0.12)`)
  - Warning / sign-in needed / thinking: `#F59E0B` (tinted bg `rgba(245,158,11,0.12)`)
  - Error / removed diff line / Stop button: `#EF4444` (tinted bg `rgba(239,68,68,0.12)`)

## Typography (Max 2 Families)
- **UI Sans:** `'Segoe UI', system-ui, -apple-system, sans-serif` (14px conversation prose at `1.6` line-height, 12px–13px controls & drawers, weights 400 / 500 / 600)
- **Code Mono:** `'Cascadia Code', 'Cascadia Mono', Consolas, monospace` (fenced code blocks, inline code, file paths, diffs, and tabular counters only)

## Layout & Architecture (v2.0.0 True Gemini Chat Background Engine + Antigravity Execution)
- Dual Quota Separation (Honest Connections):
  - **Left Brain (`Gemini Chat`)**: connects to real `https://gemini.google.com/app` via a managed, isolated **Google Chrome / Edge `--headless=new` worker** (`%APPDATA%\twinpilot\gemini-profiles\<accountId>`). Signs in once in visible real Chrome, closes automatically on login, and runs invisibly in the background so **100% of chatting & planning uses Gemini Chat quota** and shows ONLY models your Gemini Chat account actually has (never Antigravity-only Carbon).
  - **Right Brain (`Antigravity`)**: warm `agy` stream-json worker used for actual workspace edits, terminal commands, skills & MCP tools (`Auto (Think First)`, `Helium`, `Hydrogen`, `Carbon`, `Neon`, `Claude Sonnet/Opus`).
- Single-row native titlebar: `44px` fixed height (`-webkit-app-region: drag`, controls `no-drag`, `142px` right padding reserved for Windows `titleBarOverlay` buttons) with sidebar toggle (`PanelLeft`), per-chat project button (`Standalone Chat` or `<ProjectName>`) offering **Connect Existing Folder**, **Create New Project Folder**, **Recent Projects**, and **Detach from Chat**, conditional `Brief & Rules` button (only when a project is attached), `Tools` button (live Antigravity Capabilities drawer), `Usage`, and dual-engine readiness status.
- Standalone New Chats: clicking **New Chat** (or `/new`) starts a clean standalone chat (`workspaceRoot: null`, neutral empty cwd `%APPDATA%\twinpilot\standalone-cwd`, zero project scans). Asking a standalone chat to build shows a calm inline **Choose a folder to build in** card (**Create New Folder** or **Connect Existing**).
- Antigravity-Style `/commands`: typing `/` in the composer opens a quiet keyboard-navigable command palette (`/plan`, `/goal`, `/compact`, `/new`, `/project`, `/brief`, `/tools`, `/review`, plus discovered custom workflows). Supports chaining (e.g. `/plan /goal ...`), 1-click **Approve & Build** on `/plan` turns, and clean **Context compacted** divider cards on `/compact`.
- Live Antigravity Capabilities Bridge: `CapabilitiesService` dynamically discovers installed MCP servers & cached tool schemas, user/builtin/plugin/workspace skills, global & workspace rules, and plugins. Shares a compact token-budgeted manifest with Gemini Planner (excluding `twinpilot-gemini`) and supports automatic 1-round-trip `ask_agy` inspection.
- Antigravity-Style Live Thinking & Working Steps: collapsible **Thinking... / Thought for Ns** disclosure panel inside each turn (capturing native `thinking_delta`, `thinking_tokens`, and Planner `<thinking>...</thinking>` streams cleanly without tag flicker) plus crisp working steps with kind-specific Lucide icons (`read`, `edit`, `search`, `command`, `mcp`, `skill`, `thought`), per-step duration badges (`0.4s`), and expandable details.
- Universal Drag & Drop & Chat Import: drop any folder, code/text file, ZIP archive, image, or document directly onto the chat area (or use the composer **Attach** menu). ZIP archives are safely extracted (Zip-Slip & size-capped) into `%APPDATA%\twinpilot\attachments\`; external folders/ZIPs are forwarded via `--add-dir` to both Planner and Builder. Chips inside the composer show thumbnails/icons, file counts, `×` remove, and 1-click `Open` for folders or extracted ZIPs.
- Collapsible left sidebar (`w-[252px]`, `#0F1215`, `border-r #222831`): `New Chat` CTA, **Chat Project** card (Standalone `Connect` / `New Folder`, or connected project with `Brief & Rules`, `Switch`, and `Detach`), and searchable `History` list with `All | Project` filter (defaults to `All` so standalone chats never disappear).
- Gemini & Antigravity connection: defaults to **One Google Account (`unified-oauth`)** via official `agy login` (1-time Google OAuth approval screen — never opens `gemini.google.com`, zero browser tabs required to stay open). Both Planner (`--mode plan`) and Builder (`--mode accept-edits` / `auto`) stay warm as persistent `stream-json` workers with `--conversation` resume per chat session and 10-minute idle TTL. Live remaining 5-hour & weekly quota percentages come from `agy usage`. Optional external connectors (`Gemini CLI`, `Browser Extension Bridge`, legacy `Built-in Window`) live quietly under collapsed **Settings → Advanced**.
- Think-First Auto Routing: the `Smart` preset defaults Builder to **`Auto (Think First)`** — Planner answers greetings and questions directly (bypassing disk/git scans for greetings), and picks `fast` / `balanced` / `deep` Builder models automatically when edits are needed while showing the chosen route quietly (`Helium` or `Helium → Hydrogen`).
- Project Brief & Rules engine (`ProjectBriefService`): stores per-project `brief.md`, `rules.md`, and `meta.json` under `%APPDATA%\twinpilot\projects\<hash>\` (optional opt-in mirror to `<project>/.twinpilot/`). Auto-generates stack/layout/doc summary, appends rolling Recent Work after completed turns, snapshots handoff state right before switching Google accounts, and automatically injects Rules + Brief + Handoff context into prompts for both Planner and Builder.
- Centered conversation column: `max-w-[780px]` scrollable thread with:
  - Quiet empty state with a single calm **Sign in with Google** card (only when signed out) and 3 starter prompts.
  - Right-aligned user message bubbles.
  - Left-aligned assistant blocks with collapsible **live work timeline** (human-readable steps showing real filenames and zero dead handoff gaps, never raw CLI output), live streamed text in the chat bubble, expandable inline file diffs with Undo, and clean rendered Markdown answer.
- Single elevated bottom composer (`rounded-2xl`, never `overflow-hidden` so popovers open cleanly above):
  - Quiet single-line account-switch handoff note when a new Google account is about to receive the Project Brief & Rules.
  - Top quick-pick preset strip: `Smart` · `Fast` · `Deep` · `Direct Edit` · `Antigravity Only`.
  - Bottom controls row: custom dark popover pickers (`GeminiModelPicker` labeled `Gemini Planner` in unified mode, `AgyModelPicker`, and 4-level `PermissionPicker`), optional `Files` button, and primary Send/Stop control.
- Slide-over drawers (`fixed inset-x-0 bottom-0 top-[44px]`): `Files`, `Project Brief & Rules`, `Changes`, `Usage` (with live 5-hour & weekly quota bars + local counters), and plain-English `Settings` (`Google Account` single card with live quota & **Switch Account**, `Workflow & Safety`, `Desktop App`, and collapsed `Advanced`).

## Strict Anti-Slop & Zero-CLI Rules
- Never display two chatbots side-by-side in the main window.
- Never open visible CLI/terminal windows or expose raw `agy.exe` paths, flags, or raw stdout logs to normal users.
- No purple/indigo/cyan gradients or glowing borders.
- No eyebrow/kicker pills above headings.
- No emoji or unicode glyphs substituting for Lucide icons.
- No nested card-inside-card soup or decorative vanity metrics.
- No idle pulsing animations (spin icons only during real active work).
