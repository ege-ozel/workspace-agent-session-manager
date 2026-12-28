# Changelog

## 0.32.0

- Panel: `panelPlacement: below` stacks panels top to bottom, each new one in an even row under the panel you are in. Opening a session whose panel tab was not shown since a reload no longer opens it twice. `panelPlacement: grid` and *Arrange Panels in a Grid*: panels side by side and below, up to 3 per row (6 = 2 × 3).
- Panel (experimental): *Continue without terminal* for a closed Codex session. The panel drives Codex through its own `codex app-server` (one process per panel, closed with it): send, add to the running turn, interrupt, and answer Codex's approvals and questions from the card. Errors (usage limit, ...) show under the message box.
- Panel: native input queues, transcript-confirmed delivery, recoverable pending messages and explicit reconnect/resume actions. Open panels, drafts and appearance survive reloads.
- Panel: highlighted code/diffs, full tool inputs, recorded errors and interruptions, elapsed work time, repository and recorded permission/mode details, and Esc to interrupt a verified busy session.
- Panel: reliable following near the bottom, shared result scrolling, code change markers, local slash suggestions, font controls, and compatible startup when media updates before the running Extension Host.
- Projects: repo ordering, panel-aware focus and an explicit Panel/Terminal choice on every conversation open. Codex terminal mappings recover across reloads without guessing by title or folder.
- Added a native-parity audit identifying which features require a live agent transport rather than transcript parsing.
- Panel: the working line shows what the terminal shows: elapsed time, output tokens of the turn and the last recorded step (`● Working (42s · ↓ 1.2k tokens · running Bash)…`), for Claude and Codex.
- Windows: Codex terminals revived by *Reload Window* typed mouse moves into Codex as `[MC…` (VS Code restores the mouse mode without its encoding). Terminals started from here are now restarted on the same conversation right after the reload; setting `codexRestartAfterReload` (`always` / `ask` / `never`).
- Faster: opening a long Claude transcript skips the API-request copies it stores without decoding them (about a third of its bytes), and the live turn state is read backwards from the end only. A 134 MB transcript opens in ~0.35 s instead of ~0.85 s.
- Fixed: a restored Panel of another extension's provider showed "could not be restored" when that provider registered after VS Code restored the tab. Tool rows with details showed their ▸ on a line of its own.
- Panel: Claude's questions (`AskUserQuestion`) show like the terminal menu above the message box: ↑/↓, Enter, 1-9, *Type something*, *Chat about this* and Esc to cancel; a single-choice question is answered from the panel. The tool row shows the question instead of a bare name.
- Panel: *Send now* on a message waiting in Claude's queue: stops the current reply and Claude takes the message at once (like Esc in its terminal).
- Fixed: messages sent while Claude was working and taken into the running turn were missing from the Panel and stayed as *No delivery confirmation*; Claude records them as `queued_command` attachments, which are now read as your messages.
- Panel: new panels open as tabs in the group that already holds a panel instead of one more column each (setting `panelPlacement`: `together` / `beside`). Drag a tab to split the editor area up / down or left / right.
- Panel: the project (repository folder name) heads the panel in large type, with the session title beside it; the full path stays below and says *Path copied* when clicked.
- Panel: the marks beside the scrollbar point to your messages (were code changes), and *Your last message* above the message box jumps to it while it is out of view.
- Panel: Ctrl+C copies the selected text (the webview's own copy did not reach the clipboard) and says *Copied*.
- Panel: each panel keeps its own text size (− / + changed every panel). The look button skips a look with the same background (under a dark VS Code theme the editor look and the dark design looked alike, so one click seemed to do nothing). The Send button is as tall as the message box.
- Panel: the orange glow when a question starts only fades in and out (it repainted the whole panel on every frame).
- Panel: an edit or write request shows as *(requested)* until its result is recorded; held messages survive closing the panel; first-run setup screens hold the first message.
- Fixed: a click on an answer could reach another terminal or a permission prompt when the question changed at that moment. The panel now checks before every key.
- Fixed: a message sent while a direct Codex connection dropped went back to the message box although Codex may have received it; it is now marked unconfirmed. Codex refusing an addition to a running turn no longer starts a second turn.
- Fixed: cancelling one of two identical waiting messages removed the wrong one; waiting messages could be hidden after a reload; a second panel with the same title opened twice.
- Fixed: context use was missing for Claude Haiku 5.5. Codex commands are titled by the command, not by the path of the shell that ran them.
- Fixed: unusual tool output, empty questions and very deep quotes no longer break a panel; pictures of an earlier batch are released.

## 0.31.9

- Panel: code blocks get a *Copy* button on hover (like tables), and selected text is put on the clipboard as plain text by the Panel itself, in case the webview's own copy did not.

## 0.31.8

- Panel: the message box is always there, and sends to any terminal of this window the session runs in, also an agent you typed into a shell (checked live first). A closed session is resumed by sending. When nothing can take the text (the session is open in another process) it says so and keeps your text.
- Panel: the look button goes VS Code → dark → terminal, so the first click shows a change. The header is one thin row (title and repo in its tooltip). The 20 px side bands VS Code adds around a webview are gone. In the enlarged picture a click is one zoom in / one zoom out; the wheel still zooms freely.

## 0.31.7

- Fixed: a code block inside a list item (``` indented under a bullet) showed as stray backticks with the code as plain text; it is a code block now.

## 0.31.6

- Panel look: the **◐** button now cycles three looks: VS Code editor colours (default), the terminal's background, and a fixed dark design that stays dark under any VS Code theme. One choice for all panels, remembered. (Reload the window after installing: an open panel keeps running the old script.)

## 0.31.5

- Panel: a closed session can be continued from the Panel. Type and send: the session is resumed in a terminal, and the message is typed once the agent is up (shown as *queued* meanwhile). The Terminal button just shows the terminal again; typing works in both places (the 0.31.4 lock is gone).
- Panel: pasted pictures show as small cards above the message box (several are fine, click to enlarge, × to remove); their file paths are added when you send.
- Enlarged picture: click zooms in step by step and only then offers zoom-out, the mouse wheel zooms both ways, ✕ or Esc or a click outside closes.

## 0.31.4

- Panel: **Terminal / Panel** is a real switch now. *Terminal* shows the terminal and marks itself active, and the message box says to type there; clicking the message box or *Panel* puts the terminal away again. Before, both looked active and text typed into the wrong one.

## 0.31.3

- Panel: paste a picture (Ctrl+V) into the message box. It is saved as a temporary file (`agent-sessions-paste` in the temp folder, cleaned after a day) and its path is put into the message, which the agent reads as an attached image.

## 0.31.2

- Panel: a **◐** button in the header switches the background between the editor's and the terminal's, so the panel can match the terminal beside it. The choice is shared by all panels and remembered.
- Panel: orange now also marks what is happening or pending: *working…* in the header pulses, the message box is outlined orange while you type, a queued message has an orange edge, and your own messages carry a thin orange edge.

## 0.31.1

- **Open Panel...** in the Command Palette (*Agent Sessions: Open Panel...*): pick any session, open ones first (running, or waiting for you), then the latest closed ones. The Panel button on a Projects row only shows on hover, so it was easy to miss.
- **New session with a Panel**: the new-session menu offers *<Agent> in terminal + Panel*. The Panel opens next to the terminal once the agent has the session; a Claude session has no transcript until its first message, so it starts empty (*Type your first message below*) and fills in live. The agent's own VS Code panel is now called *in its own extension panel* in that menu.
- The Panel keeps watching when a new session's project folder does not exist yet.
- Fixed: the queued-message line in the Panel showed a space wherever the message had an *s* (a mistyped whitespace pattern).
- Times in lists and details past a day read `2d 3h ago` instead of `51h 20m ago`.

## 0.31.0

- **Panel view**: open any session as a conversation in an editor tab, next to its terminal (the **preview** button on a Projects row, its right-click menu, or the toolbar of an agent terminal started from here). Markdown tables are real tables with *Copy* (as cells) and *Enlarge*; images from tool results and your messages show as thumbnails and enlarge on click; tool calls are one-line chips and results fold open smoothly.
- **Message box** in the Panel: Enter or Ctrl+Enter types the text into the session's terminal, Shift+Enter adds a line, several lines are pasted as one block. Only terminals started from here can be typed into; other sessions are read-only, with *Resume in terminal* for a closed one. A panel turns read-only when its terminal closes or moves to another session (`/clear`, `/resume`).
- While Claude's terminal shows a question (permission prompt, menu) the Panel does not type, since Enter would answer it: it shows *Waiting in terminal*, glows orange and holds your message until the question is answered.
- Header with model, effort, context, 5h and weekly bars (orange from 80%).
- Long sessions open fast: the last 200 items first, images read from the transcript only when scrolled into view (about 2 MB of memory for a 135 MB transcript instead of about 38 MB).
- Session lists are cached per file by modification time and size: refreshes no longer re-read every transcript.
- New API for other extensions: `Provider.readTranscript` (enables the Panel for a provider), `ChatItem`, `SessionEntry.waitingFor`.
- Unit tests (`npm test`).

## 0.30.17

- Projects view: right-click a repo for *Move Up* / *Move Down* / *Move to Top*; the order is remembered.
- Right-click menus: sessions get resume / close / archive / delete, repos get *New Agent Session...* on top.
- Restart terminal: right-click a session with our terminal, or *Restart All Agent Terminals* in the Projects menu. Closes the terminal and resumes the session in a fresh one.
- *Explorer Follows Active Terminal* (Projects menu, off by default): the active terminal's repo is shown in the Explorer, and Usage and Projects move under the Explorer so revealing a repo does not switch the sidebar away from them.
- Session rows: the tooltip (and the details dialog) show the model and reasoning effort of the last turn, plus the context used.
- Terminals started from Projects keep their session mapping across window reloads, Codex too; older Codex terminals are re-attached by their name, their session id in the launch arguments, or by being the only open Codex session in their folder.
- Codex limits use the newest report for each window across recent transcripts; readings older than an hour are marked as outdated.
- The new-session menu closes when you click elsewhere.
- *Debug: List Terminals and Open Sessions* command for diagnosing terminals that are not matched to their session.

## 0.30.12

- Projects view: its title says what **+** on a repo starts (*+ Claude*), and the button to change it moved from the **…** menu to the title bar.
- README: screenshots of the views, the status bar and the quick picks.

## 0.30.11

First Marketplace release.

- Status bar: context, 5-hour and weekly usage of Claude Code and OpenAI Codex, following the session in the active terminal; hover for the same bars as the Usage view.
- Usage view: the same numbers as bars, with one context row per open session.
- Projects view: every agent's sessions grouped by repo, with new (agent, model, effort, attached files), resume, close, rename, archive, unarchive and delete. Sessions outside the workspace are listed under *Other folders*.
- Rename any closed session from the Projects view (✎ on the row); open ones in a terminal through the agent's `/rename`.
- The active terminal's session is highlighted in the Projects and Usage views. Sessions already running in one of the window's terminals (also after a window reload, or Claude Code typed into a shell) open that terminal instead of offering to resume them again. A Claude terminal follows `/clear` and `/resume` to its new session.
- Sessions list with details and bulk delete.
- Agent terminal toolbar: `/context`, `/usage`, `/compact`, `/model`, mode switch and the agent's slash-command menu.
- Provider API for other extensions to add agents.
- Live Claude limits (opt-in): Claude Code's status line saves its 5h / weekly numbers on every reply, and gives the context window of new models too. Its button is yellow until you choose, then green (on) or dimmed (off), and the script can be read (Show Script) before it is installed.
- A green / yellow / red dot next to each agent in the Usage view: how fresh its 5h / weekly numbers are.
- Claude limits from /usage: no script needed. Copy Claude Code's `/usage` dialog, check what was read, save. The terminal toolbar's `/usage` button leads straight into it.
- Outdated limit readings are drawn fainter, with a `~`.
- Local only: reads the agents' own files and runs their own CLIs. No network requests, no telemetry, never the agents' logins.
