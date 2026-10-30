# Panel QA report (2026-10-29)

Hand-run checks of the Panel and terminal wiring in an **isolated** VS Code (own `--user-data-dir`, own extensions
dir, a copy of this extension, `CLAUDE_CONFIG_DIR` / `CODEX_HOME` in a temp folder, inherited `VSCODE_*`,
`CLAUDE_CODE_*` and `CODEX_*` variables removed). The window was driven over its DevTools port and a small helper
extension (`demo/qa-*.js`, git-ignored); the user's own VS Code windows were never touched. Real agent CLIs:
Codex `gpt-6.1-sol` (until the 5-hour limit ran out), Claude Code 2.1.312 `claude-haiku-5-5`.

Unit tests: 169 / 169 (`npm test`).

## Verified with real agents

| Area | Check | Agent |
|---|---|---|
| Sending | One Enter sends at idle (three messages in a row); pastes of 500 / 1000 characters arrive as one block | Codex |
| Sending | Two messages while busy go to the native queue and run without an extra Enter; a combined transcript record confirms both | Codex, Claude |
| Sending | First message from a closed terminal resumes the session and is delivered once | Claude |
| Interrupt | Esc stops a busy turn; the draft stays | Codex |
| Dialogs | A real dialog sets `waitingFor: "dialog open"`; panel input is held, no Esc is sent; delivered after approval | Claude |
| Dialogs | Edit / Write approval: the call shows *(requested)*, never "written", until the result is recorded | Claude |
| Dialogs | A held message survives closing and reopening the panel and is not sent twice | Claude |
| Startup | First-run setup screens hold the first message until setup is done | Claude |
| Compaction | `/compact` shows "requested", then the recorded completion | Codex, Claude |
| Handover | A session open in another process: message held, sent exactly once after the explicit handover | Codex |
| Reload | Reload Window keeps the terminal connection and the draft; unconfirmed messages come back unconfirmed, never resent | Codex, Claude |
| Open / close | Panel closed and reopened 5 times from the terminal toolbar: no black panel, no duplicate terminals | Codex |
| Open / close | Terminal closed → panel says so; sending reopens the conversation and the reply arrives | Claude |
| Ways in | Projects row (asks Panel / Terminal, last choice first), terminal toolbar, palette *Open Panel...* | both |
| Live line | `● Working (5s · ↓ 98 tokens · running Bash)…` during an 8 s Bash command; step cleared after the result, line gone at turn end | Claude |
| Scrolling | Following within 48 px of the bottom; scrolled-up reading stays put on new replies; wheel and middle button over an expanded script move the main scroll | Codex |
| Look | Theme cycle, font size, composer grow / shrink, `/co` suggestion, code and diff colouring, full script / full output editors, no horizontal overflow at 366 px | both |
| Codex mouse | After Reload Window, mouse moves over a revived Codex terminal typed `[MC…` (reproduced); *Restart* in the new notice resumed the same thread in a fresh process and the prompt stayed clean | Codex |
| Restore | A panel of a provider registered by another extension after start-up is restored (was "could not be restored") | fixture |

## Limits that remain (by design or by the data on disk)

- The panel reads transcripts; it does not stream tokens. Claude writes a reply's thinking and text blocks when the
  reply is complete, so `thinking` appears late; long tool runs show as `running <tool>` while they run.
- Codex writes no approval / question state to disk: the panel cannot hold input for a Codex approval prompt.
- Esc can move Codex's native queue back into its input box; the panel cannot read that box.
- Codex mouse after a reload: only terminals started by this extension can be restarted. A Codex typed into a shell
  needs `codex resume` by hand. The root cause is VS Code's terminal revive (mouse encoding not restored).
- Not run against Codex after its 5-hour limit was reached: the live working line (covered by unit tests on real
  rollout shapes) and the Projects **+ / ▶ / archive / delete** row for Codex.
- macOS / Linux were not part of this run.
- Answering a Claude question from the panel: a live question was answered with ↓ + Enter in the card (`ANSWER=Green`);
  click, ↑/↓ + Enter and Esc also against Claude's `/theme` menu, also after a reload. Claude 2.1.314 often writes the
  question to the transcript only with the answer (2 of 3 in a timing run), and then the panel can only point to the
  terminal; that is also why "Type something" / "Chat about this" could not be run live (Claude stopped asking after
  the closed retries).
- *Send now* (Esc) live: the running reply stopped and the queued message was answered within 2 s. Enter in the empty
  prompt, as Claude's hint says, did not interrupt a text-only reply.
- Ctrl+C in the panel (real keys): selection written through the clipboard API, *Copied* shown.
