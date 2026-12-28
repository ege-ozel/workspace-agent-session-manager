# Workspace Agent Session Manager

> **Feature complete.** The extension is maintained: bugs and changes in the agents' files are fixed, but no large new features are planned.

Every AI coding agent session of your workspace in one place, grouped by repo, with how much context, 5-hour and weekly allowance it has used. Built in: **Claude Code** and **OpenAI Codex**. Other agents can be added by other extensions.

- **Every folder of a multi-root workspace.** The Claude Code panel starts and lists sessions of the first folder only; here each repo gets its own sessions, and new ones start in the right folder.
- **Both agents, side by side.** Claude Code and Codex sessions in one tree, their limits in one view, following the terminal you are in.
- **Nothing leaves your machine.** It reads the files the agents already keep on disk and runs their own CLIs. No network requests, no telemetry, no API keys, and it never reads your agent logins.

![Usage and Projects views in the side bar, with the status bar's hover showing context, 5-hour and weekly bars](images/screenshots/overview.png)

## Features

- **Projects view**: every agent's sessions grouped by repo, multi-root workspaces included. Start, resume, close, rename, archive and delete sessions; the active terminal's session is highlighted, and one already running opens its terminal instead of starting twice.
- **Panel view**: any session as a conversation in an editor tab, next to its terminal: Markdown tables as real tables (copy as cells, enlarge), images you can see and enlarge, and a message box that types into the session's terminal.
- **Status bar**: context / 5h / weekly usage per agent, following the session in the active terminal. Turns yellow at 80%, red at 95%.
- **Live Claude limits** (opt-in): fresh 5h / weekly numbers on every Claude Code reply, from Claude Code's own status line. Or paste them from `/usage`.
- **Usage view**: the same numbers as bars with reset times; one named, short context bar per open session.
- **Sessions list**: open or all sessions with their context use, details and bulk delete.
- **Agent terminal toolbar**: `/context`, `/usage`, `/compact`, `/model`, mode switch and a menu of the agent's slash commands, for agent terminals started from here.

## Requirements

- VS Code 1.93 or later.
- Claude Code and/or OpenAI Codex used on this machine, as a VS Code extension or a CLI. An agent that has never run here is not shown.
- To start or resume sessions in a terminal, the agent's CLI:
  - Claude: `~/.local/bin/claude`, else the copy bundled with the Claude Code extension, else `claude` on PATH.
  - Codex: the copy bundled with the OpenAI (ChatGPT) extension, else `codex` on PATH.
- Developed and tested on Windows. macOS and Linux work with the limits listed under [Known limitations](#known-limitations).

## Status bar

- **ctx** = % of the active session's context window used
- **5h / wk** = % of the 5-hour / weekly allowance used
- `~` = the limit reading is older than an hour (configurable for Claude with `workspaceAgentSessions.claudeLimitsMaxAgeMinutes`) and may be outdated
- `—` = not reliably determinable

**Hover** an item for the same bars as the Usage view, with the session's name, reset times and where the limits came from.

![Hover on the Claude status bar item: context, 5h and week bars with reset times](images/screenshots/status-bar.png)

The items sit at the **bottom-right of the status bar** (it must be visible: *View → Appearance → Status Bar*). Right-click the status bar to hide an agent.

They follow the **active terminal**: with several agent terminals in one window (e.g. one per repo), switching terminals switches the numbers to that terminal's session. Terminals started from the Projects view are matched exactly: by the resumed session id, by the agent's process id (Claude), or by the terminal's start time (Codex, whose sessions carry no process id). Their launch records survive a window reload. Direct Codex resume terminals from older versions can be recovered from the session id in their launch arguments. For other terminals, the folder picks the newest session there. Without a matching session, the newest session of the workspace is shown, never one from another repo; a terminal started from here waits for its own session instead.

Hover for reset times and data age. Click for the menu: open the panel, re-read local data, Claude plan usage, agent commands, the sessions lists, bulk delete.

![The status bar menu](images/screenshots/menu.png)

## Live Claude limits

Claude Code keeps its 5h / weekly numbers in memory only, so without help they go stale (shown faded, with a `~`). It does hand them to its **status line** command on every reply. Turn on *Live Claude limits* (status bar menu, or the pulse button in the Usage view) and the extension:

- sets Claude Code's status line in `~/.claude/settings.json` to a small script in `~/.claude/agent-sessions/`, which saves what Claude Code passes in and prints `ctx 31% · 5h 69% · wk 49%` under the prompt;
- keeps your previous status line, if you had one, and puts it back when you turn this off (it asks first, and shows what it replaces).

The confirmation names the script file and the exact command written to `settings.json`; **Show Script** opens the script's full text before anything is written (`statusline.ps1` on Windows, `statusline.sh` elsewhere). The pulse button in the Usage view is **yellow** until you have answered once (on, off, or /usage instead), then **green** when on and **dimmed grey** when off. If something else replaces the status line later, you are told once. Next to each agent's name, a dot of the same colours says how fresh its 5h / weekly numbers are.

**Rather not run a script?** Use *Claude limits from /usage* (status bar menu, the command palette, or *Use /usage Instead* in the dialog above). Run `/usage` in Claude Code, select the dialog's text and copy it; the extension reads the clipboard, shows what it understood, and saves it after you confirm. If you started that Claude Code terminal from here, it types `/usage` for you. Such a reading is a snapshot: it ages like any other and fades after an hour. Claude Code's `/usage` dialog writes nothing to disk, so there is no way to pick it up without the copy.

It works while Claude Code runs **in a terminal**: the Claude Code panel in VS Code runs no status line. Limits are per account, so one terminal session keeps the numbers fresh for all of them. Sessions already running may need a restart to pick it up. Turn it off before uninstalling the extension to get your old status line back.

## Data sources

| Value | Codex | Claude Code |
|---|---|---|
| Active session | the active terminal's session (by id, else its folder), else the newest main-thread rollout in `~/.codex/sessions/YYYY/MM/DD/` (last 7 day folders; subagent threads skipped; workspace preferred) | running sessions in `~/.claude/sessions/<pid>.json` → `~/.claude/projects/<cwd>/<id>.jsonl` (the active terminal's session by id / pid / folder first, then the workspace's); else the newest transcript of the workspace |
| Context used | last `token_count` event: `last_token_usage.total_tokens / model_context_window` | last main-chain assistant `message.usage`: input + cache creation + cache read tokens ÷ context window (from a `/usage` report, a `[1m]` model suffix, or the `workspaceAgentSessions.claudeContextWindows` setting) |
| 5h / weekly | newest valid `token_count.rate_limits` for each window (300 / 10080 minutes), compared by report timestamp across recent transcripts: `used_percent`, `resets_at` | newest of: *Live Claude limits* (above), *Claude limits from /usage* (above), a `/usage` report in the active transcript, or `~/.claude/vscode-claude-status-cache.json` (written by the *vscode-claude-status* extension, if installed) |

Without one of these sources, Claude's 5h / wk show `—`. Readings older than `workspaceAgentSessions.claudeLimitsMaxAgeMinutes` (default 60) get a `~`: usage only grows within a window, so an old reading may understate it. A window whose reset time has passed shows `0%` until fresh data arrives.

## Usage view

The **Agent Sessions** icon in the activity bar opens two views (drag them to the secondary side bar or the panel if you like; right-click the activity bar to hide the icon).

**Usage** shows 5h, week and context per agent, with reset times and where the limits came from. Click an agent for its sessions list. *Context* shows one row per open session, even with a single session, each with its name and a short teal bar. Limit bars are blue, turning orange at 80% and red at 95%; the active terminal's row is highlighted. Click a row to jump to its terminal, or to see its details when it has none. Title bar: refresh, *Live Claude limits*, delete several sessions.

![Usage view: 5h, week and one context bar per open session, for Claude and Codex](images/screenshots/usage-view.png)

## Projects view

The Claude Code panel only starts and lists sessions of the **first** workspace folder. The Projects view lists each workspace folder (with no folder open, each session's folder) with the sessions of every agent. Sessions started outside the workspace are listed under *Other folders*.

![Projects view: Claude and Codex sessions grouped by repo, open ones highlighted](images/screenshots/projects-view.png)

- **+** in the title bar: new session. Pick the agent, repo, model and effort; the *Attach files* button on each step adds files to the first message.
- **+** on a repo: new session there. It starts the agent set in `workspaceAgentSessions.defaultAgent` at once, or asks. The view title says which (*Projects + Claude*); the robot button in the title bar changes it. Right-click the repo for the full menu, including the agent's own panel. *Move Up* / *Move Down* / *Move to Top* there change the order of the repos; it is remembered.
- **⧉** on a repo: open the repo in its own window (for the agent's panel there).
- Click a session or its **Open Session** button: choose **Panel** or **Terminal** each time, with the last choice listed first. Providers without transcripts use terminals. Other entry points follow the conversation's last choice in this workspace.
- The session of the **active terminal** is highlighted, and selected as you switch terminals. Also for Claude Code started by hand in a shell, and for terminals from before a window reload.
- On a closed session: **▶** resume in a terminal in its repo, **✎** rename, **archive**, **delete** (Claude Code and Codex show the new name too).
- On a session started from here and still open: `/context`, `/compact`, `/model`, **✎** rename (through the agent's own `/rename`), and **✕** to close its terminal. Its right-click menu adds the slash-command menu.
- Right-click any session for its details.
- Sessions open outside this window's terminals (the Claude panel, the Codex app, another window) are tinted. They can't be closed from here, and resuming them would start a second process on the same conversation.
- *Archived (n)* under each repo: **unarchive**, **delete**.
  - Codex: `codex archive` / `codex unarchive` (moves to / from `~/.codex/archived_sessions`).
  - Claude has no archive of its own: the transcript is moved to `~/.claude/archived-sessions/` and back. Until it is unarchived, Claude Code doesn't list it.

![New session, one step at a time: agent, repo, model, effort](images/screenshots/new-session.png)

## Panel view

![Four sessions of Claude and Codex open side by side as panels, with the Usage and Projects views in the side bar](images/screenshots/panel.png)

Open panel tabs and their text drafts are restored after Reload Window, using VS Code's saved editor layout.
Restoring a panel does not reveal a terminal or resume an agent. Recorded Codex file changes and Claude Edit/Write
requests show their code in expanded, collapsible blocks with numbered lines and local Highlight.js syntax colours; added and removed lines have distinct backgrounds. Code appears as it is recorded in the transcript, rather than as a simulated typing animation. Expanded details have a left guide line and a Close button; the heading or Escape also collapses them.

A terminal can't show images, and it smears wide Markdown tables. The **Panel** shows the same session as a conversation in an editor tab (so it can be split and dragged like any editor), next to its terminal. The agent keeps running in its terminal: the panel only reads the transcript the agent already writes, and types into that terminal. Both views always agree, and everything the terminal offers (permission prompts, `/model` menus, plan approvals) stays there. Terminal mode is unchanged.

Ways to open one:

- **Command Palette → *Agent Sessions: Open Panel...***: a list of your open sessions (`●` running, a bell when it waits for you) and the latest closed ones, of every agent. The list opens on the session of the terminal you are in.
- **New session with a Panel**: **+** (or *New Agent Session...*) offers *Claude in terminal + Panel* next to *Claude*. It starts the terminal as usual and opens the session's Panel next to it as soon as the agent has the session, without waiting for the first message; type that first message in the Panel's message box. (*... in its own extension panel* is the agent's own VS Code panel, a different thing.)
- The **preview** button on a session row in the Projects view (also in its right-click menu), or the button in the toolbar of an agent terminal started from here.

- **Tables** are real tables. Hover one for **Copy** (as cells: pastes into Excel / Sheets; the text stays selectable too) and **⤢** (enlarge).
- **Images** from tool results (screenshots) and from your messages show as thumbnails when scrolled into view; click one to enlarge it. An enlarged table or image closes with a click outside it, a click on the image, or Esc.
- **Tool calls** are one-line chips, results are folded. Notes that neither you nor the agent wrote (a compaction, a background task, an interrupted request) are folded and dim.
- **Header**: the project (repository folder name) in large type with the session title, then agent, model and effort, and the session's context, the 5-hour and the weekly allowance as bars (blue / teal; any bar at 80% or more turns orange). While the agent is working, only the header's working indicator pulses orange (steady with reduced motion); a status below the conversation also confirms sending and waiting. Codex shows elapsed work time from its recorded turn start. Like the terminal's own line, the status reads e.g. `● Working (42s · ↓ 1.2k tokens · running Bash)…`: time since your prompt, output tokens of this turn and the agent's last recorded step (`thinking`, `running <tool>`, `writing`). It comes from the transcript, so a step shows once the agent has written it (Claude writes a reply's thinking when that reply is complete); long tool runs show while they run. Usage bars retain their normal colours. Codex activity follows its recorded turn start, completion and interruption events. Claude's 5h / weekly need *Live Claude limits*; a missing value is left out. The **Terminal** button shows the session's terminal; **◐** cycles the panel's look: VS Code editor colours → dark design → terminal background (one choice for all panels, remembered); a look that would show the same background as the current one is skipped, so each click changes something. The **− / +** buttons adjust conversation, code and input text from 11 to 22 px; click the size number to reset to 14 px. Each panel keeps its own text size, also across reloads. Pasting pictures into the message box shows them as small cards; each is saved as a temporary file and its path is added to the message, which the agent takes as an attachment. A closed session shows the box too: sending resumes it in a terminal and types the message once the agent is up.
- **Message box**: Enter or Ctrl+Enter sends; Shift+Enter adds a line. Dictation tools can paste with Ctrl+Shift+V. Sending to a closed session resumes its terminal in the background. The panel types only into a terminal connected to the same session; if none can be identified, it restores the text and explains why.
- **Reconnect**: when no terminal is connected, **Continue here** stays visible below the message box, even for a session detected as running. **Connect terminal** lets you select an unrecognized direct Codex terminal. Continuing a running conversation opens its terminal so any native resume confirmation is visible; messages stay held until you choose **Continue in panel**. Cancelling or closing the terminal preserves your text. An existing connection is reused before starting another terminal.
- The header also shows the conversation title and full repository path (click to copy), plus Codex's recorded mode, approval policy and sandbox. **Esc to interrupt** below the conversation stops a verified busy agent without moving focus. Esc closes an open menu, image or focused detail first.
- Expand a tool call to inspect its recorded arguments or complete script. Long result previews offer **Open full output** in a VS Code text editor. Recorded Codex errors, warnings and interrupted turns remain visible. A panel that cannot finish loading shows a retry message instead of staying blank.
- Type `/` for command suggestions above the input (`/co` narrows to `/compact`, for example). Arrow keys select, Tab or click completes, Escape closes. Suggestions come from the provider's local command definitions; dynamic agent menus and plugin commands are not queried through an API.
- **Follow-up messages** go to the agent's own input queue: Claude uses Enter; Codex uses Tab while busy and Enter at idle (Enter for slash/shell commands). Prompts are pasted as one block, with submission kept separate from the next paste. A muted message bubble says acceptance is unconfirmed until a matching new user record appears. A combined record can confirm several consecutive messages. After 10 seconds without confirmation, or when the terminal disconnects, the notice says delivery is unconfirmed; a terminal write alone never means the agent is working. **Copy** and **Copy to input** preserve access to the text. After a reload, unconfirmed messages remain visible and are never automatically sent twice.
- **Context compaction**: sending `/compact` from the panel shows “Context compaction requested”. A recorded live compaction phase shows “Compacting context” with elapsed time; completion remains in the conversation. Current Codex CLI rollouts may record only completion, so automatic compaction cannot always be distinguished from other work while it runs. The panel does not infer compaction from context usage alone.
- **While the terminal asks a question** (Claude: a permission prompt or a menu is open), Enter would answer it, so the panel holds your message until the dialog closes. **Cancel** restores held text. Starting a closed session also holds input until ready. Codex records no permission-dialog state. Providers without native queue support wait for idle. If the connected terminal disappears, held messages return to the input instead of waiting forever.
- **Claude asks you a question** (its `AskUserQuestion` menu): the panel shows it like the terminal does, above the message box: ↑/↓ to move, Enter or 1-9 to pick, *Type something* for your own answer, *Chat about this*, Esc to cancel. The panel picks the same row in the terminal's menu after checking the question is still open. Several questions or several choices are answered in the terminal.
- **Where panels open**: as tabs together in one editor group (drag a tab to the bottom or a side to split the area your way); `workspaceAgentSessions.panelPlacement: beside` opens each one in a new column instead, `below` stacks them: each new panel opens in a row under the panel you are in, and the rows share the height evenly, `grid` lays them out like a honeycomb: up to 3 side by side, rows below (6 panels = 2 rows of 3), rebuilt when a panel opens or closes. *Agent Sessions: Arrange Panels in a Grid* does the same once, whatever the setting.
- **Finding your way**: the orange marks beside the scrollbar are your messages (hover for the text, click to go there); *Your last message* above the message box appears while your last message is out of view. Ctrl+C copies selected text.
- **Codex without a terminal** (experimental): on a closed Codex session the panel offers *Continue without terminal*. The panel then runs Codex's own `codex app-server` for that conversation instead of a terminal: messages go straight to Codex (a message sent while it works joins the running turn), *Esc to interrupt* stops it, and Codex's command / file-change approvals and its questions appear as a card above the message box. Errors such as a reached usage limit show under the message box. Slash commands still need the terminal: *Use terminal instead* closes the connection, and the next message reopens the conversation in a terminal. Closing the panel ends that Codex process. While connected, the conversation counts as open in Codex, so a terminal cannot take it at the same time.
- **Send now**: a message you sent while Claude works goes to Claude's own queue; *Send now* on it stops the current reply and has Claude take it right away (Esc in its terminal does the same).
- Long sessions open fast: the panel loads the last 200 items first (*Show earlier* for the rest), and images are read from the transcript only when they come into view.
- New messages follow the bottom while you are within 48 px of the end. Scroll up to read without being pulled down, even when an image finishes loading; returning to the bottom resumes following. Sending your own message also returns to the latest content.
- Expanded code and tool output share the main vertical scrollbar, so wheel and middle-button scrolling do not get trapped inside a result. Small teal marks beside that scrollbar locate code changes; hover for file names and line counts, or click to jump there. Nearby marks share a tooltip.

## Sessions list

Click a status bar item → **Claude sessions... / Codex sessions...** (or *Agent Sessions: Show Sessions...*):

![Claude sessions list with context use, state and folder per session](images/screenshots/sessions-list.png)

- Opens with the **open** sessions and each one's context used:
  - Claude: sessions loaded in a running Claude Code process (e.g. an open panel tab), shown as `working` or `open`.
  - Codex: sessions loaded in a running Codex process (Windows only, see below), plus any active in the last 24 hours.
- **Show all sessions** lists every session; **←** goes back.
- Sessions running in one of this window's terminals are marked with a terminal icon; **Enter** goes to that terminal instead of starting the session again. The list opens on the active terminal's session.
- Per row: **(i)** details (tokens / window, model, last activity, folder), **trash** to delete.
- **☑** in the title bar (also in the menu and the Usage view): tick several closed sessions and delete them with one confirmation.

## Agent terminals

While an agent terminal started from here is active, its toolbar gets buttons for that agent's commands: `/context` and `/usage` (Claude), `/compact` (asks first, since it can't be undone), `/model`, the mode switch (Shift+Tab), and a menu with the rest of the agent's slash commands. Claude's `/usage` button then offers *Read Clipboard*: copy the dialog and its numbers go to the Usage view (`/usage` itself saves nothing).

## Settings

| Setting | Default | |
|---|---|---|
| `workspaceAgentSessions.defaultAgent` | *(empty)* | Agent that **+** on a repo starts at once (`claude`, `codex`, or a registered provider's id). Empty asks each time. |
| `workspaceAgentSessions.claudeContextWindows` | current Claude models | Context window (tokens) per Claude model id prefix. Claude Code doesn't record it per turn; models not listed show `—` for context. |
| `workspaceAgentSessions.claudeLimitsMaxAgeMinutes` | `60` | Claude limit readings older than this are shown with `~`. |
| `workspaceAgentSessions.pollSeconds` | `60` | Fallback polling interval; file watching handles most updates. |
| `workspaceAgentSessions.codexRestartAfterReload` | `always` | Windows: after *Reload Window*, VS Code gives a Codex terminal back its mouse tracking but not the encoding Codex asked for, so moving the mouse over it types `[MC…` into Codex. Codex terminals started from here are restarted on the same conversation (idle ones at once, busy ones when their turn ends; text typed into the Codex prompt itself is lost): `always`, `ask` once per reload, or `never`. A Codex you typed into a shell yourself is never touched: exit it and run `codex resume` there. |

## What it reads and changes

- **Reads** `~/.claude` (or `$CLAUDE_CONFIG_DIR`): `projects/`, `sessions/`, `vscode-claude-status-cache.json`, plus this extension's `archived-sessions/`; and `~/.codex` (or `$CODEX_HOME`): `sessions/`, `archived_sessions/`, `session_index.jsonl`, `thread-writer-locks/`, `models_cache.json`. Never the agents' credentials.
- **Changes** files only when you ask for it:
  - Delete: Claude removes `<id>.jsonl` and its `<id>/` folder; Codex runs its own `codex delete --force <id>`, so Codex's index stays consistent. Always behind an "Are you sure?" dialog.
  - Archive / unarchive: see the Projects view.
  - Rename: Claude appends a `custom-title` line to the transcript, as its own `/rename` does; Codex appends to `session_index.jsonl`, as its own `/rename` does. Never for a session a process has open.
  - *Live Claude limits*: Claude Code's `statusLine` setting and `~/.claude/agent-sessions/`, see above.
  - *Claude limits from /usage*: `~/.claude/agent-sessions/usage-pasted.json` (the numbers you confirmed). The clipboard is read only when you run that command.
- **Open sessions are never deleted, archived or moved** (the agent would keep writing to them). Close the tab or quit Codex first.
- **Runs** the agents' CLIs in terminals you start from here or through Codex's app-server. It closes only terminals it started itself. The Panel's message box can also type into a live Claude Code session in your shell when it identifies the terminal.
- **Lists processes** (process id and parent id only, via `Get-CimInstance Win32_Process` on Windows, `ps` elsewhere) once per new Claude Code process, to find which terminal it runs in.

## Known limitations

- Codex "open" detection uses Codex's thread lock, which only blocks reads on Windows. On macOS and Linux, "open" means active in the last 24 hours.
- Claude's 5h / weekly numbers stay fresh only with *Live Claude limits* and a Claude Code terminal session. Otherwise they come from the last reading (faded, `~`, or one you pasted from `/usage`) or show `—`.
- The Claude Code panel serves the first workspace folder only. Use a terminal session or **⧉** for other repos.
- Sessions open in the Claude panel or the Codex app can't be closed from here.
- Codex reports no process id. Terminals started from here keep their mapping across reloads; older direct resume terminals can be recovered from their launch arguments. Codex typed into a shell, and new Codex terminals launched before 0.30.10 and already reloaded, cannot be matched exactly.
- The first listing reads the end of every transcript (later ones only the files that changed), so the Projects view may take a moment the first time with many hundreds of sessions.
- The Panel opens a session by reading its whole transcript once, which takes about a second for a 100 MB one.

## Adding an agent

Each agent is one **provider** (see [`src/api.ts`](src/api.ts)):

```ts
interface Provider {
  id: string;                       // 'gemini'
  name: string;                     // status bar label
  watch?: WatchSpec[];              // files/folders whose changes trigger a refresh
  read(ctx): Snapshot | Promise<Snapshot>;              // ctxUsed / fiveLeft / weekLeft / resets
  listSessions?(ctx, scope): SessionEntry[] | Promise<...>; // optional: sessions list ('open' | 'all' | 'archived')
  openSessionsLabel?: string;                             // heading for 'open', e.g. 'Running'
  deleteSession?(session, ctx): void | Promise<void>;     // optional: delete button
  terminal?(ctx, cwd, resumeId?, options?): { shellPath, shellArgs }; // optional: new / resume in a terminal
  launchChoices?: { models, efforts };                    // optional: model / effort steps for a new session
  panelCommand?: string;                                  // optional: command opening the agent's own panel
  slashCommands?: { command, detail, options? }[];        // optional: agent terminal commands
  archiveSession?(session, ctx); unarchiveSession?(session, ctx); // optional: archive
}
```

**Requirement:** the agent must run on this machine through VS Code (as a VS Code extension or as a CLI in VS Code's terminal) and write its session / usage data locally where the provider can read it. Cloud-only agents with no local state can't be supported without network calls, which this extension does not make.

**Built in:** add `src/providers/<agent>.ts` exporting a `Provider`, and list it in `BUILT_IN` in [`src/extension.ts`](src/extension.ts).

**From another extension** (no changes here needed):

```ts
const api = await vscode.extensions.getExtension('egeozel.workspace-agent-session-manager')?.activate();
context.subscriptions.push(api.registerProvider({
  id: 'myagent',
  name: 'MyAgent',
  watch: [{ path: '/path/to/state', recursive: true }],
  read: () => ({ available: true, ctxUsed: 40, fiveLeft: 80, weekLeft: 65 }),
}));
```

Each provider is isolated: if one throws or returns bad data, only its own item is affected.

## Build

```
npm install
npm test          # compile + unit tests (node:test, synthetic fixtures)
npm run package   # clean build → workspace-agent-session-manager-<version>.vsix
code --install-extension workspace-agent-session-manager-<version>.vsix
```

Working on the code (human or AI agent): start with [AGENTS.md](AGENTS.md).

---

Not affiliated with or endorsed by Anthropic or OpenAI. Claude and Claude Code are trademarks of Anthropic; OpenAI and Codex are trademarks of OpenAI.
