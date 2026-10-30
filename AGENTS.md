# AGENTS.md — map of this repo

VS Code extension (`egeozel.workspace-agent-session-manager`) that shows context / 5h / weekly usage of local AI coding agents
(Claude Code, OpenAI Codex) in the status bar, and lets the user manage their sessions (list, details, resume,
close, archive, delete), grouped per repo. **Local only**: it reads the agents' files on disk and calls their own
CLIs; no network requests, no telemetry. User-facing docs: [README.md](README.md) (also the Marketplace page).

## Files

| Path | What lives there |
|---|---|
| `src/api.ts` | The `Provider` contract + data types (`Snapshot`, `SessionEntry`, `SessionScope`, `TerminalSpec`). Public: other extensions can register providers. Change it with care. |
| `src/extension.ts` | Everything VS Code-facing: provider registry, refresh loop, status bar items, quick picks, both tree views, commands. |
| `src/providers/claude.ts` | Claude Code: reads `~/.claude` (or `$CLAUDE_CONFIG_DIR`). |
| `src/providers/statusline.ts` | Live Claude limits: installs / removes our Claude Code status line script (no `vscode` import, so node-testable). |
| `src/providers/codex.ts` | Codex: reads `~/.codex` (or `$CODEX_HOME`); mutations go through the `codex` CLI. |
| `src/providers/codex-app.ts` | `CodexApp`: Codex without a terminal, a `codex app-server` JSON-RPC client for one thread (`Provider.direct`; no `vscode` import). |
| `src/util.ts` | Small fs/JSON/path helpers (`scanBackward` reads JSONL files from the end, `norm` for path comparisons, `pidAlive`, ...), and `StatCache` (per-file results keyed by mtime + size, for the session lists). |
| `src/transcript.ts` | JSONL transcript reading for the Panel: `readLines` (from a byte offset, complete lines only, with their offsets), `readLineAt`, `lazyImage` (an image item that holds no picture, only its place in the file). |
| `src/panel/` | The Panel view. `panel.ts` = the webview panel (vscode); `view-model.ts` = what the webview receives (`toView`, `headerOf`; no `vscode` import); `markdown.ts` = our small Markdown renderer; `send.ts` = what to type and when (`terminalText`, `sendState`); `pick.ts` = the "Open Panel..." rows (`pickItems`), `ago`, `waitFor` (no `vscode` import). |
| `media/` | The Panel's webview script and CSS (plain files, no bundler). Loaded through `asWebviewUri`, so they must not be in `.vscodeignore`. |
| `test/` | `node:test` unit tests against `out/` with synthetic fixtures in `test/fixtures/` (`npm test`). |
| `docs/superpowers/` | Design notes of the Panel view (spec, plan, mockups); left out of the `.vsix`. |
| `package.json` | `contributes`: commands, activity bar container + 2 views, menus (inline buttons via `when` clauses), settings. |
| `CHANGELOG.md` | Release notes, shown on the Marketplace "Changelog" tab. One entry per published version. |
| `images/` | `icon.svg` = source of `icon.png` (render at 256x256); `activity.svg` = the same gauge as a line icon, no `<mask>` (masks render grainy in the activity bar). `screenshots/` = README pictures, taken from made-up sessions (`CLAUDE_CONFIG_DIR` / `CODEX_HOME` on fake data, a separate `--user-data-dir`), never real ones; left out of the `.vsix`, the Marketplace loads them from GitHub. The maintainer's local `demo/start-demo.ps1` (git-ignored) opens that setup. |
| `out/`, `*.vsix` | Build output (git-ignored). |

## Architecture

```
providers (claude.ts, codex.ts, 3rd-party via Api.registerProvider)
   │  read(ctx) → Snapshot              listSessions(ctx, scope) → SessionEntry[]
   │  watch: WatchSpec[]                delete/archive/unarchiveSession, terminal(...)
   ▼
extension.ts: register(p) → Entry { p, status bar item, watchers, last Snapshot }
   │  fs.watch change → 1.5 s debounce → refresh(e) → render() + treeChanged
   │  fallback poll every `pollSeconds`
   ▼
UI surfaces
   • status bar item per provider (right side)  → click → menu()
   • menu() quick pick → showSessions() / deleteMany()
   • showSessions(): sessions quick pick ('open' ↔ 'all', Back button, per-row (i) / trash, ☑ → deleteMany)
   • deleteMany(): multi-select quick pick of closed sessions + one confirmation
   • "Usage" webview (workspaceAgentSessions.view): per agent, 5h / weekly / context bars; from two open sessions on,
     Context splits into one named row per session (click = its terminal, else details)
   • "Projects" tree (workspaceAgentSessions.projects): sessions of all providers grouped by repo
   • Panel (panel/panel.ts): one editor webview per session, rendered from Provider.readTranscript;
     the message box types into our terminal for that session (PanelHost, implemented in extension.ts)
```

- **Provider isolation**: every provider call is wrapped; one failing provider must never affect another's item.
- **Capabilities are optional**: UI shows an action only if the provider implements it (`listSessions`,
  `deleteSession`, `archiveSession`/`unarchiveSession`, `terminal`). Keep new features capability-driven.
- **Projects view**: repos = workspace folders (or each session's cwd if no folder is open); a session belongs to
  the deepest folder containing its `cwd`. Reloads are coalesced (`reloadProjects`, 3 s) because listing reads every
  transcript. Tree item `contextValue` is a dot-joined flag list (`psession.resume.archive.delete.`) matched by
  regexes in `package.json` menus.
- **Terminals**: "new" / "resume" run the agent CLI directly as the terminal process (`shellPath` = exe, no shell
  quoting) with `cwd` = repo. `launched` maps our terminals to sessions (resumed id, or Claude's pid) so "close"
  can only ever close terminals this extension started. `/clear` / `/resume` move a terminal's process to another
  session: `resolveLaunched` re-reads Claude's id from its pid record; Codex terminals keep their first thread.
- **Other terminals** (`termPids`, `hostTerminal`, `adoptTerminals`): `launched` is in memory, but terminals survive
  a window reload (the pty host keeps the process). A terminal whose own process id equals a live session's pid is
  one of ours (users run agents in a shell), so it is put back into `launched`. An agent typed into a shell is found
  by walking parent pids (`processParents` in util.ts: PowerShell CIM on Windows, `ps` elsewhere; ~0.5 s, so once per
  new pid). Those can be shown (`windowTerminalFor`) but never closed or typed into. Codex has no pid: not covered.
- **Active terminal highlight**: Projects row label `highlights` + `reveal` (needs `getParent`, so the view is a
  `createTreeView`), Usage row `.act`, sessions quick pick `activeItems`. `reveal` only when the active session
  changes, not on every reload (a busy session reloads the tree every few seconds).
- **Codex terminal recovery on Windows**: revived terminals can omit `shellPath` / `shellArgs`. `codexResumeProcesses`
  reads actual Codex process commands and `recoverCodexTerminals` requires both the terminal pid and an exact
  `resume <session-id>` match. Do not restore ownership by title or cwd: several sessions can share both.
- **Codex mouse after a reload (Windows)**: the pty host restores a revived terminal's mouse *tracking* (1003) but not
  its SGR *encoding* (1006), so xterm sends X10 reports (`ESC [ M` + 3 bytes) that ConPTY passes to Codex as text
  (`[MC#'[MC%…` in its prompt). Codex sets its modes only at startup; resize, focus events and Ctrl+T do not resend
  them (tried in QA), and an extension cannot write to a process terminal's screen. `repairRevivedCodex` restarts
  *our* revived Codex terminals on the same thread (`restartTerminal`, background unless active), only while idle,
  by default without asking (`codexRestartAfterReload`: always / ask / never; the user asked for it to just happen). Shell-hosted Codex is never touched.
- **Focus**: `refresh()` passes `ctx.focus` = the active terminal's session (`focusFor`: our terminals by id/pid/
  start time, any terminal by its shell-integration cwd). Providers pick it first, then fall back to the workspace
  rule. Claude matches by pid; Codex has none, so it matches by `startedAt` (`ownedThread`, see below).
  Refreshes on active-terminal change. Needs VS Code ≥ 1.93 (`Terminal.shellIntegration`).

- **Panel view** (`src/panel/`, `media/`): optional provider capability `readTranscript(file, from)` → `ChatItem`s
  and the next byte offset, so a live session parses only what was appended (half-written last line left for the
  next pass; a file shorter than `from` was replaced: re-read from 0). The agent keeps running in its terminal: the
  panel never starts a process, it reads the transcript (watching the folder, 300 ms debounce, 5 s poll) and types
  with `Terminal.sendText`. Webview gets the last 200 items (`FIRST_BATCH`), earlier ones on request; images are
  `{ref}` placeholders and `ChatItem` image `load()` reads one picture from disk when it scrolls into view (built-in
  providers keep no base64 in memory; `data` stays for third-party providers). Message text is escaped by the host
  (`markdown.ts`, `userHtml`); the webview uses `textContent` for everything else; CSP allows only a nonce'd script and
  `data:` images. **Typing rules** (`send.ts`): into a terminal in `launched`, or one this window runs the agent in
  (`hostTerminal`, an agent typed into a shell; then only while a *fresh* listing says the session is live, else the
  text would run as a shell command), and only while the host says that terminal is still on the panel's session
  (`PanelHost.terminalSessionId`, after `/clear` it is another one). The message box is never disabled: a send that
  cannot be typed anywhere (open in another process, terminal moved on) is refused with a message and the text comes back. While Claude's pid record says `status: "waiting"` (`SessionEntry.waitingFor`) Enter would answer the
  agent's question, so text is held in a queue and typed after the next *fresh* check (`PanelHost.fresh` re-lists the
  open sessions; the cached entry can be seconds old). Control characters are stripped from what is typed (an Esc
  could end a bracketed paste early). Codex has no such state. The header's ◐ button cycles the look (editor / dark / terminal):
  `bg` message → globalState `panelTheme` → every state message carries `theme` → `body.term` / `body.dark` in
  `panel.css` (every colour derives from the `--bg`, `--fg`, `--side`, ... variables defined on `body`, never straight
  from `--vscode-*`). Sending from a panel whose session is closed
  (`SessionPanel.resumeWith`) resumes it through `PanelHost.resume`, queues the text and types it once a fresh listing
  says the session is live (the terminal's first keystrokes are lost before that; 60 s cap). Pasted pictures: webview
  card + `pasteImage` → temp file in `os.tmpdir()/agent-sessions-paste`; the path is appended to the sent text.
  A missing connection is not proof that the session is in another window. Keep the composer and the reconnect
  notice visible together: **Continue here** also works for live sessions; **Connect terminal** explicitly pairs
  an unrecognized direct Codex terminal. Resuming a live session reveals its terminal and holds input until the user
  chooses **Continue in panel**, so a native "resume anyway" dialog cannot consume the queued message. Re-check and
  reuse an existing connection before launching another process; never close an external process to take over.
- **Panel delivery and scrolling**: `Provider.queueInput` opts into the CLI's own input queue (Claude Enter, Codex
  Tab while busy, Enter at idle; slash/shell commands use Enter). Native plain prompts always use bracketed paste,
  including single lines, with a separate submit and a gap before the next paste. Busy state never holds those providers' messages locally.
  Permission dialogs and startup still hold input. `panel/delivery.ts` acknowledges pending bubbles only from matching
  new user transcript items, including exact combined records for consecutive submissions. Terminal writes do not
  imply agent activity. After 10 s without acknowledgement or on disconnect, delivery is marked unconfirmed, never
  auto-resubmitted. Persisted pending text comes back as unconfirmed after reload.
  `/compact` shows a requested state; only an explicit provider phase (`SessionEntry.activity`) claims active compaction.
  The current Codex CLI was observed writing completion (`compacted` / `ContextCompaction`), but no start event.
  `media/scroll.js` follows within 48 px of the bottom; scrolling up pauses even late image/resize following. Expanded
  results share the main vertical scroll; change markers beside it link to code blocks. Transcript watching coalesces
  writes in 300 ms batches rather than waiting for writing to stop (5 s fallback poll).
  Slash suggestions above the input come from `Provider.slashCommands`; no live agent menu API or plugin command discovery.
- **Agent questions** (`openQuestion` in view-model.ts): while `waitingFor` is set and the newest tool call is an
  unanswered `AskUserQuestion`, the panel shows it like the terminal menu (↑/↓, Enter, 1-9, Esc; rows = options,
  "Type something", "Chat about this"). `Provider.answerKeys(row, text?)` makes one single-choice question answerable;
  Claude: Down × row, the typed text on the "Type something" row, Enter (read from the 2.1.x binary: the menu opens on
  option 1, the "Other" row is a text field while focused, Down past it reaches "Chat about this"; only one
  non-multiSelect question submits without the "Submit answers" review). Esc = `interruptInput` closes it. `answer`
  re-checks the session (fresh, still waiting) and the question's item index before typing, one key per write.
  **Claude does not always write the call while its menu is open**: in QA (2.1.314) one question in three was written at
  once, the others only together with the answer, so then the panel can only say *Answer in terminal* (no other source:
  `sessions/<pid>.json` holds only `waitingFor: "input needed"`). QA without a login: `/theme` also sets `waitingFor`, and a synthetic AskUserQuestion line in the QA transcript
  makes the card appear (`demo/qa-ask-click.js`, `qa-ask-keys.js`). `Provider.sendNowInput` (Claude: Esc; QA: Esc stops
  the reply and the queued message is taken at once, Enter in the empty prompt waits for the next step) adds **Send now** to pending messages already handed to the agent's queue, only while busy and asking nothing.
- **Direct connection** (`Provider.direct`, Codex: `providers/codex-app.ts`): *Continue without terminal* on a closed
  session (fresh check: not live, no terminal) starts `codex app-server` (not the daemon) for that one thread: JSON-RPC,
  one object per line on stdio, `initialize` → `initialized` → `thread/resume`. Messages: `turn/start`, or `turn/steer`
  with `expectedTurnId` while a turn runs; `turn/interrupt`. Server requests → `DirectRequest` → the question card
  (`direct: true`, `chat: false`, `other` only when Codex allows free text): command / file approvals answer
  `accept` / `acceptForSession` / `decline`, Esc `cancel`; `item/tool/requestUserInput` answers `{answers:{[id]:{answers:[label|text]}}}`,
  Esc `{answers:{}}` (Codex's tool text: no answers = continue with best judgment). Other requests (permission
  profiles, MCP forms) are declined with a JSON-RPC error and a notice. The app-server writes the same rollout and holds
  the writer lock, so the transcript reader, delivery acknowledgement and `live` detection are unchanged; busy and
  waiting come from the connection (`postDirectState`). Slash commands are refused there (no `thread/compact/start`
  etc. yet). The process exits on stdin EOF (checked), so a window reload leaves no locked thread. Protocol types:
  `codex app-server generate-ts --out <dir>` (0.164, marked experimental). QA: `demo/qa-direct.js`. Live in QA (2026-10-31): send,
  steer into a running turn, interrupt, usage-limit error. Not live: approvals / questions (the QA Codex runs with
  approval `never`; covered by the fake server in tests). Several server requests at once are queued and answered one
  by one. `close()` ends stdin and resolves on exit (kill after 3 s); sends and reconnects wait for it, since the lock
  lasts until the process is gone. `launch()` refuses a session a panel holds this way (`heldByPanel`), so no path
  starts a second writer. A bare `codex` on Windows (npm `.cmd`) is spawned through a shell.
- **Panel placement** (`panelColumn` in panel.ts): new panels join the group of an existing panel (the active one if it
  holds a panel) unless `panelPlacement` is `beside`; `ViewColumn.Beside` for each one squeezed every panel into a narrow column. `below` (`stackBelow`): focus a panel's group, `workbench.action.newGroupBelow`, open in `ViewColumn.Active`, then `evenEditorWidths` (each split halves one group). After a reload VS Code restores a background panel only when first shown, so `openPanel` and `arrangePanels` first show such tabs once (`restoreHidden`; matched by title but never closed by title, since two sessions can share one; tabs that never restore are skipped next time). `grid` / *Arrange Panels in a Grid* (`arrangePanels`): `vscode.setEditorLayout` with `gridRows(n)` (pick.ts: ≤ 3 columns, even rows), then `panel.reveal(i + 1)` moves each known panel into its cell (cells are numbered row by row) and `keepEditor` pins it (a moved webview lands as a preview tab, which the next editor in that group replaces); focus goes back to the text editor that had it; in `grid` mode it reruns 150 ms after a panel opens or closes (not while all close on deactivate).
- **Navigation and copy** (`media/panel.js`): the scrollbar marks (`change-pins`, kept name) are the user's messages;
  `#lastmsg` jumps to the last one (pending bubbles first) while it is out of view. Ctrl/Cmd+C writes the selection with
  `navigator.clipboard` (the copy event fires in VS Code's webview but its clipboard data did not arrive, seen in QA).
- **Live working line**: `TranscriptChunk.turn` = `TurnEvent`s (start / tokens by key / step / end) from the provider
  (`claudeTurn`, `codexTurn`); the panel folds them with `applyTurn` and sends `turn: { tokens, step }` while busy.
  Claude repeats one message's `usage` on every block line (key = `message.id`); Codex writes `token_count` after each
  request, sometimes twice (key = running total). A start or end resets, so `lastTurn` reads lines backwards and stops
  there (no second full parse). Steps are what is on disk: Claude writes a reply's thinking/text blocks when the reply is
  complete, so `thinking` appears late; `running <tool>` covers the long waits.
- **Transcript read cost**: about a third of a long Claude transcript is `{"type":"api-request…` lines (request
  copies); `readLines(file, from, skip)` drops them by their first bytes before decoding (`BOOKKEEPING` in claude.ts).
  Keep that regex anchored to lines that *start* with `{"type":` and never match user / assistant / system lines.
- **Ways into the Panel**: the Projects row button / menu (`openSessionPanel`), the terminal toolbar (`openActivePanel`),
  the palette's `openPanelPick` (open sessions, then ≤ 50 latest closed; `pickItems`), and "<agent> in terminal + Panel"
  in the new-session chain (`newSessionFlow` → `launch` → `panelWhenKnown`). That last one asks nothing new: it polls
  `reloadOpenOf` (which runs `resolveLaunched`) every 1.5 s for up to 60 s until the terminal's `Launched.sessionId`
  is in the agent's open list (and, for Claude, its pid is ours), then opens the Panel; no answer = quietly nothing.
  Not before `Launched.pid` is known: until then `resolveLaunched` can only match by folder, which names an *older*
  session of the repo. A new Claude session has no transcript (and maybe no project folder) yet, so the Panel opens
  empty and `SessionPanel.watch()` re-attaches its folder watcher on each pass until the folder exists.
  Projects row/open actions ask **Panel / Terminal** on every open, with the last choice first; other entry points
  follow the saved choice. The webview header includes the full cwd and recorded Codex mode/permission settings.
  `Provider.interruptInput` enables Esc only after a fresh check of the exact live busy session, outside paste/startup/dialogs.
  `ChatItem.tool.detail` retains full call input; large previews have an explicit full-text editor action.
  Register webview message listeners before assigning HTML. Keep new media compatible with an already loaded older
  host's HTML (local junctions update media immediately); load a missing scroll helper and create missing controls.
  Seed a visible loading state and support retry rather than leaving a blank panel. Native parity limits and the
  transport roadmap are in `docs/panel-native-parity.md`; do not infer live approvals/process counts from completed records.
- **Session list cache**: `listClaudeSessions` / `listCodexSessions` keep what a file's content decides (title,
  context, model) in a `StatCache` keyed by mtime + size (Claude also by the `claudeContextWindows` setting); liveness,
  busy / waiting and Codex titles are asked again every call. A full listing prunes entries of vanished files, an
  `open` listing never does.

## Agent data on disk (the non-obvious part)

**Claude Code** (`~/.claude`)
- Transcripts: `projects/<encoded cwd>/<uuid>.jsonl` + optional sibling folder `<uuid>/` (subagents, tool results).
  Encoded cwd = every non-alphanumeric char → `-`.
- Open sessions: `sessions/<pid>.json` = `{ pid, sessionId, cwd, status: 'idle' | 'busy' | 'waiting', waitingFor?, ... }`,
  valid while the pid is alive. "Open" = a Claude Code process (usually a panel tab) has it loaded. Not time-based.
  `/clear` rewrites `sessionId` in place to the new session, same pid (seen in 2.1.292); the old transcript is then
  closed. `status: "waiting"` + `waitingFor` (e.g. "dialog open", "input needed", "sandbox request") while a dialog or
  permission prompt is open: taken from the 2.1.x binary, **not yet confirmed in a real prompt** (check the value
  seen there). `busy` is false while waiting.
- Transcript lines the Panel shows (`claudeItems`): `user` / `assistant` with `message.content` blocks `text`,
  `tool_use`, `tool_result` (its `content` may hold `{type:"image",source:{type:"base64",...}}`: Playwright
  screenshots), user `image`. Skipped: `thinking`, titles, `system`, `isMeta`. Not typed by the user although `user`:
  `isCompactSummary` (→ note), `<command-name>` slash commands, `<local-command-stdout>` (ANSI codes and HTML entities),
  `<bash-input>` / `<bash-stdout>` (the `!` mode), `<task-notification>` (background tasks, the most common),
  `<system-reminder>` / `<ide_opened_file>` / `<browser_instruction>` / `<local-command-caveat>` (injected, dropped),
  `[Request interrupted by user]` (→ note). A message typed while Claude works and taken into the running turn has no
  `user` line: it is an `attachment` line `{ attachment: { type: "queued_command", prompt, commandMode: "prompt",
  origin: { kind: "human" } } }` (plus `queue-operation` enqueue / remove `absorbed_mid_turn` lines) → user bubble. `<pasted_content id=…>` is the user's own paste (voice, clipboard): shown
  without the tag.
- 5h / weekly limits are kept in memory only. Claude Code passes them (`rate_limits.five_hour|seven_day`:
  `used_percentage` 0-100, `resets_at` epoch s) to the `statusLine` command's stdin after each reply, documented at
  code.claude.com/docs/en/statusline. Only the terminal UI runs the status line, not the VS Code panel. On Windows the
  command runs via Git Bash, else PowerShell, so ours is a `powershell -File` (works in both); elsewhere `sh`.
  `/usage` in a terminal is an Ink dialog and writes nothing; the text variant that writes `usageReport` to the
  transcript is gated (`isEnabled`, apparently a feature flag; never seen in a transcript as of 2.1.291).
- The no-script alternative (`limitsFromUsage` / `parseUsageText`): the user copies the `/usage` dialog and we read the
  clipboard. Its text, from the 2.1.291 binary: blocks titled "Current session", "Current week (all models)",
  "Current week (<model>)", each with "N% used" and "Resets <time>" ("9pm (Europe/Istanbul)", "Oct 11, 3pm").
  Saved to `agent-sessions/usage-pasted.json`, one more source in `getClaude`. If Claude Code rewords the dialog,
  the parser finds no match and says so (manual entry was tried and dropped: the user found it pointless).
- Rename = append `{ type: "custom-title", customTitle, sessionId }` (what /rename writes). A custom title beats any
  `ai-title`, even a newer one (`transcriptTitle`).
- Archive is **ours**, not Claude's: `archived-sessions/<encoded cwd>/<uuid>.jsonl` (moved, same layout).
- CLI: `~/.local/bin/claude(.exe)`, else the VS Code extension's `resources/native-binary/`. Resume: `--resume <id>`.

**Codex** (`~/.codex`)
- Rollouts: `sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl`; first line `session_meta` (cwd, subagent markers).
  Titles: `session_index.jsonl`.
- Open sessions: a running Codex process holds a byte-range lock on `thread-writer-locks/<uuid>.lock` for every
  thread it has loaded; `codex delete/archive` fail while it is held. Detected by a 1-byte read → `EBUSY`
  (Windows only; on macOS/Linux the lock is advisory, so 'open' falls back to "active in the last 24 h").
- Archive: `codex archive|unarchive <id>` moves rollouts to/from `archived_sessions/` (flat).
- Lines the Panel shows (`codexItems`): `response_item` with `payload.type` `message` (`input_text` / `output_text` /
  `input_image` with `image_url: "data:image/png;base64,..."`), `function_call` (`arguments` is a JSON string),
  `custom_tool_call` (`input`), and their `*_output` (string or block array, images inline). Skipped: `reasoning`,
  `event_msg`, `turn_context`, `token_usage_record`, `world_state`, `agent_message`, every `developer` message, and
  `user` messages Codex injected (`<environment_context>`, `# AGENTS.md instructions`, `# Files mentioned by the
  user` (the image itself stays), `<external_codex_apps_open_page>`, the reviewer's "The following is the Codex agent
  history…" dump of dozens of text blocks). `compacted` lines → note (their `replacement_history` repeats the old
  conversation: never rendered), `<hook_prompt>` → note. Left as user bubbles although not typed by the user:
  `<send_user_message_question_reply>` (the user's answer) and multi-agent "Task notification …" messages. No
  approval / question state is written to disk, hence no `waitingFor`.
- Nothing in a rollout identifies the process, so two terminals in one repo cannot be told apart by cwd. `ownedThread`
  uses time instead: a terminal owns the first thread that appeared after it started. Rollout start time comes from
  the file name (**local** time; the stamp inside the file is UTC), and writer locks are counted in because they
  exist before the first message. No thread after the terminal's start = no number, never another session's.
- CLI: bundled with the OpenAI extension (`bin/<os>-<arch>/codex(.exe)`), else `codex` on PATH.
  Always mutate through the CLI so Codex's index stays consistent. Exception: rename. The CLI has none, and Codex's
  own /rename appends `{ id, thread_name, updated_at }` to `session_index.jsonl` (newest line wins), so we do the same.

**Claude Code VS Code panel limitation** (why the Projects view exists): the panel starts sessions in, and lists
sessions of, the **first** workspace folder only, and its commands take no folder argument. Other repos can only
be served via terminal sessions or by opening the repo in its own window (`openInWindow`).

## Rules

- Never delete, archive or move a session that is open (`live`). Providers re-check right before acting.
- Destructive actions always go through a modal confirmation; archive/unarchive are reversible and don't.
- Validate paths before touching files (`closedTranscript` in claude.ts; UUID check in codex.ts).
- Network: none, and no new runtime dependencies. In particular, never call the Claude API with the user's Claude Code
  login (`.credentials.json`): Anthropic's terms forbid third-party tools from using Free/Pro/Max credentials. Claude's
  limits come from our status line script ("Live Claude limits", opt-in), `/usage` reports, and the
  vscode-claude-status cache. `settings.json` is the user's: only touch `statusLine`, only after a modal, and restore
  what was there.
- Match the existing style: terse, small functions, comments only for non-obvious "why".

## Build, install, verify

### Default local development: build, then Reload Window

The maintainer wants to test changes in the **current VS Code window**, including the current conversation.
Use this workflow for routine development; do not require F5, a version bump or a VSIX install for every change.

- Run `npm run compile` after TypeScript changes, or `npm test` when tests are appropriate (it also compiles).
  `npm run watch` is optional; Reload Window does not compile TypeScript by itself.
- The installed extension's `out` and `media` directories are Windows junctions to this repo's `out` and `media`.
  Setup verified on 2026-10-28:
  `C:\Users\4D\.vscode\extensions\egeozel.workspace-agent-session-manager-0.31.9\{out,media}`
  points to `D:\CodeSpace\workspace-agent-session-manager\{out,media}` respectively.
  The original directories were kept as `out.before-local-dev` and `media.before-local-dev` beside the junctions.
- After a successful build, tell the user to run **Developer: Reload Window in the current window**.
  Changes under `media/` need no TypeScript compilation. Reload also recreates the panel webviews.
- Before claiming this works in a new environment or after an extension update/reinstall, verify the actual
  installed extension directory and both junction targets. The versioned directory above is a local setup record,
  not a path to assume forever. If links are missing, restore the setup with the required filesystem permissions,
  preserving existing directories and validating every source, destination and backup path before moving anything.
- These two junctions do not link `package.json`, `images/` or other installed files. If a change affects those,
  explicitly synchronize the affected files or package/install for a release check; do not claim Reload Window
  alone loads files that are still stale in the installed copy.
- F5 remains an optional debugging tool. Its separate Extension Development Host does not update the main window.
  Packaging, version bumps and installation below are for release checks or an explicitly requested install.

### Release-check build and install

```
npm install
npx tsc -p .                                   # must be clean
npm run package                                # clean + compile, → workspace-agent-session-manager-<version>.vsix
code --install-extension workspace-agent-session-manager-<version>.vsix --force
```
Then in VS Code: *Developer: Reload Window*. Bump `version` in `package.json` for each install.

Optional debugging: **F5** ("Run Extension", `.vscode/launch.json`) starts `tsc --watch` and opens an Extension
Development Host window running `out/` directly, with breakpoints and `console.log` in the Debug Console. In that
window, Ctrl+R reloads the latest build. It overrides the installed copy there only; other windows use their installed
copy (with the local junction setup above, that copy also reads this repo's `out/` and `media/`).
Package + install only for a release check (the `.vsix` is what users get).

`npm test` compiles and runs the unit tests (`node:test`, no dev dependencies) in `test/` against `out/`, with
synthetic fixtures in `test/fixtures/` (no `vscode` import: `panel/panel.ts` itself is not covered, so its pure parts
live in `view-model.ts` / `send.ts`). Provider tests set `CLAUDE_CONFIG_DIR` / `CODEX_HOME` to a temp folder before
`require('../out/providers/...')`; do the same for any experiment with a **copy** of real data. Never experiment on
the real `~/.claude` / `~/.codex`. The webview (`media/`) has no automated test: check it by loading `panel.css` /
`panel.js` in a browser page with a stubbed `acquireVsCodeApi` and posted messages, and in the F5 host.

## Release (Marketplace)

1. Bump `version` in `package.json`, add the entry to `CHANGELOG.md`, make sure README matches the behaviour.
2. `npm run package` and install the `.vsix` once (see above) for a smoke test.
3. Push to GitHub first: vsce rewrites README's relative links to `repository` (`blob/HEAD/...`), so the repo must
   be public or the Marketplace page links 404.
4. `npx vsce publish` (after `npx vsce login egeozel` with an Azure DevOps PAT, scope *Marketplace → Manage*), or
   upload the `.vsix` at https://marketplace.visualstudio.com/manage. Open VSX (Cursor, Windsurf, VSCodium):
   `npx ovsx publish <file>.vsix -p <token>`.

## Open items (as of 0.30.10, 2026-10-07)

Smoke-tested inside VS Code on Windows with the installed 0.30.10 `.vsix` (2026-10-07):
- [x] Projects view renders per workspace folder; inline buttons appear per the table in README.
- [x] **+** starts Claude in a terminal in the right repo; **▶** resumes the right session there.
- [x] **✕** appears for a session started from the view. Claude is matched by pid: `sessions/<pid>.json` pid ==
      terminal `processId` (`claude.exe` is not a launcher), and after `/clear` the ✕ moves to the new session.
- [x] Archive / unarchive / delete from the view on a real (closed) session.
- [ ] The same for Codex (+, ▶, archive / unarchive / delete): not recorded.

Known limits, candidates for later:
- The first listing still reads the end of every transcript (later ones only files whose mtime / size changed).
  Codex `open` listing still walks every day folder and probes each main rollout's writer lock.
- The Panel reads a transcript's whole file on open (≈0.6 s for 135 MB, transient memory); if that ever hurts, read
  backwards from the end instead.
- Codex "open" detection is Windows-only (lock read → `EBUSY`); macOS/Linux fall back to "last 24 h".
- Sessions open in the Claude Code panel / Codex app can't be closed from here (by design: only our terminals).
- Unit tests cover the pure parts only; the webview, the typing rules inside `panel.ts` and the terminal wiring are
  checked by hand (Panel: real permission prompt `waitingFor` value, multi-line paste in both agents, `/clear`,
  terminal close, reload).
- Live Claude limits: verified on Windows in real Claude Code terminal sessions (2026-10-06: "ctx · 5h · wk" under
  the prompt, Usage view source "Claude Code status line · just now"). macOS / Linux (`sh`) only run by hand.
- No `vscode:uninstall` hook: uninstalling with live limits on leaves our status line in place (README says so).
- Terminal matching after a reload: confirmed that our Claude terminals' `claude.exe` is a direct child of the pty
  host (terminal pid == agent pid). The shell case (`claude` typed into pwsh) is untested inside VS Code.

## Gotchas

- Windows PowerShell 5.1 `Get-Content`/`Set-Content` re-encode files (BOM, mangled `—`); edit `package.json`
  with an editor or node, not PowerShell.
- `@types/vscode` is pinned to `~1.93.0`, the same as `engines.vscode`: newer types let `tsc` accept APIs that 1.93
  lacks, and vsce refuses types newer than the engine. Raise both together.
- No drag and drop in the Projects tree: a tree drop always highlights the target as "put it inside" (no line between
  rows), and a drag controller makes every row draggable, sessions too. Repos move via *Move Up / Down / to Top*
  (`moveRepo`, order in globalState `projectsOrder`).
- `when` clause regexes in `package.json` need `\\.` (JSON escape) for a literal dot.
- Never use `agentSessions` as an id: VS Code reserves that view container for its own chat sessions and drops ours
  ("View container 'agentSessions' requires enabledApiProposals: chatSessionsProvider", renderer log). Hence the
  long `workspaceAgentSessions` prefix (0.30.4). Check the renderer log for such warnings after renaming any id.
- Renamed in 0.30.3 (before any release) from "AI Usage Remaining" (`ai-usage-remaining`, prefix `aiUsageRemaining`).
  The public repo `workspace-agent-session-manager` starts at 0.30.9; the earlier history stays in the private
  `ai-usage-remaining` repo. A status line from then points at `~/.claude/ai-usage-remaining/`;
  `refreshLiveLimitsScript` moves it to `agent-sessions/` on activation (`LEGACY_DIR` in statusline.ts).
- A view title button can't change its icon, colour or tooltip at runtime. State shows by swapping commands on a
  context key: `claudeLiveLimitsIsOn` / `IsUnset` / `IsOff` (key `workspaceAgentSessions.liveLimits` = on / unset / off; icons
  `images/pulse-{on,unset,off}-{dark,light}.svg`; "unset" until the user answers once, kept in globalState), all running the same toggle. Codicons can't be coloured in
  menus, so that needs SVGs. Native modal dialogs show plain text only: no icons or colours there.
- Editor "Cannot find name 'fs'/'NodeJS'" errors when the folder isn't opened as the workspace: `tsconfig.json`
  pins `"types": ["node", "vscode"]`; restart the TS server. `tsc` is the source of truth.
