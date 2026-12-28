import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  remaining, toMs, parseJson, readJsonFile, mtime, listDir, scanBackward, readHead, grabString, inWorkspace, fallbackTitle, norm, appendJsonLine, StatCache, statOf,
} from '../util';
import { CodexApp } from './codex-app';
import { completedTurn, lastTurn, lazyImage, readLines, turnOf } from '../transcript';
import { ChatItem, Focus, LaunchChoices, LaunchModel, Provider, ProviderContext, Snapshot, SessionEntry, SessionScope, TranscriptChunk, TurnEvent } from '../api';

export const CODEX_DIR = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
export const SESSIONS_DIR = path.join(CODEX_DIR, 'sessions');
export const LOCKS_DIR = path.join(CODEX_DIR, 'thread-writer-locks');
/** Where `codex archive` moves rollouts (flat); `codex unarchive` moves them back. */
export const ARCHIVED_DIR = path.join(CODEX_DIR, 'archived_sessions');
/** Codex caches the model catalog its account may use, refreshed by Codex itself. */
export const MODELS_CACHE = path.join(CODEX_DIR, 'models_cache.json');

/**
 * A running Codex process holds a byte-range lock on thread-writer-locks/<id>.lock for every thread it has loaded,
 * and `codex delete` fails for those. Reading a locked range fails with EBUSY on Windows; elsewhere the lock is
 * advisory, so this returns false there.
 */
function threadLoaded(id: string): boolean {
  try {
    const fd = fs.openSync(path.join(LOCKS_DIR, id + '.lock'), 'r');
    try { fs.readSync(fd, Buffer.alloc(1), 0, 1, 0); } finally { fs.closeSync(fd); }
    return false;
  } catch (e: any) {
    return e?.code === 'EBUSY';
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

interface Rollout { file: string; id: string; m: number; size: number }
interface Meta { main: boolean; cwd?: string; origin?: string }

/** Header (session_meta) of a rollout never changes, so it is cached per file. */
const metaCache = new Map<string, Meta>();

function meta(file: string): Meta {
  let v = metaCache.get(file);
  if (v) return v;
  const head = readHead(file);
  const first = head.split('\n')[0];
  const p = parseJson(first)?.payload;
  if (p && typeof p === 'object') {
    v = {
      main: !p.parent_thread_id && !(p.source && typeof p.source === 'object' && 'subagent' in p.source),
      cwd: typeof p.cwd === 'string' ? p.cwd : undefined,
      origin: typeof p.originator === 'string' ? p.originator : undefined,
    };
  } else {
    // header longer than the read window: fall back to field extraction
    v = { main: !/"parent_thread_id"|"source":\{"subagent"/.test(first), cwd: grabString(first, 'cwd'), origin: grabString(first, 'originator') };
  }
  if (head) metaCache.set(file, v);
  return v;
}

const NAME_TS = /^rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-/;

/** When the session started, from the rollout's name. It is local time, unlike the UTC stamp inside the file. */
function startedAt(file: string): number | undefined {
  const m = NAME_TS.exec(path.basename(file));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : undefined;
}

/** Threads a running Codex currently holds a writer lock on, with the time the lock appeared. */
function loadedThreads(): { id: string; at: number }[] {
  const out: { id: string; at: number }[] = [];
  for (const name of listDir(LOCKS_DIR)) {
    if (!name.endsWith('.lock')) continue;
    const id = name.slice(0, -'.lock'.length);
    if (!UUID.test(id) || !threadLoaded(id)) continue;
    let at = 0;
    try { const st = fs.statSync(path.join(LOCKS_DIR, name)); at = st.birthtimeMs || st.mtimeMs; } catch { /* gone */ }
    if (at) out.push({ id, at });
  }
  return out;
}

/**
 * Which thread a terminal owns. Codex rollouts carry no process id, so two terminals in one repo are identical by
 * cwd alone; the thread a terminal owns is the first one that appeared after it started. Writer locks are included
 * because they exist before the first message: a session that has not written a rollout yet still claims its
 * terminal, instead of leaving the terminal to another session's number.
 *
 * `undefined` means no thread started after this terminal, i.e. nothing of ours to report.
 */
function ownedThread(start: number, cwd: string | undefined, mains: Rollout[]): Rollout | undefined {
  const at = new Map<string, number>();
  for (const r of mains) {
    const c = meta(r.file).cwd;
    if (cwd && !(c && norm(c) === norm(cwd))) continue;
    at.set(r.id, startedAt(r.file) ?? r.m);
  }
  for (const l of loadedThreads()) if (!at.has(l.id)) at.set(l.id, l.at);
  const first = [...at].filter(([, t]) => t >= start).sort((a, b) => a[1] - b[1])[0];
  return first && mains.find(r => r.id === first[0]);
}

/** Rollouts in day folders (sessions/YYYY/MM/DD), newest day first, limited to `days` folders. */
function rollouts(days = Infinity): Rollout[] {
  const out: Rollout[] = [];
  let seen = 0;
  const desc = (dir: string, re: RegExp) => listDir(dir).filter(n => re.test(n)).sort().reverse();
  outer: for (const y of desc(SESSIONS_DIR, /^\d{4}$/)) {
    for (const mo of desc(path.join(SESSIONS_DIR, y), /^\d{2}$/)) {
      for (const d of desc(path.join(SESSIONS_DIR, y, mo), /^\d{2}$/)) {
        if (seen++ >= days) break outer;
        const dir = path.join(SESSIONS_DIR, y, mo, d);
        for (const name of listDir(dir)) {
          const r = rolloutIn(dir, name);
          if (r) out.push(r);
        }
      }
    }
  }
  return out.sort((a, b) => b.m - a.m);
}

function rolloutIn(dir: string, name: string): Rollout | undefined {
  const id = /^rollout-.*\.jsonl$/.test(name) ? UUID.exec(name.slice(-42))?.[0] : undefined;
  const file = path.join(dir, name);
  const st = id ? statOf(file) : undefined;
  return id && st ? { file, id, m: st.m, size: st.size } : undefined;
}

const archivedRollouts = () => listDir(ARCHIVED_DIR)
  .map(n => rolloutIn(ARCHIVED_DIR, n)).filter((r): r is Rollout => !!r).sort((a, b) => b.m - a.m);

/** Context used by a rollout: last token_count's tokens ÷ the model's context window. */
function sessionContext(file: string): { ctxUsed?: number; detail?: string; model?: string; effort?: string; cwd?: string; mode?: string; approvalPolicy?: string; sandbox?: string } & Partial<CodexActivity> {
  const out: ReturnType<typeof sessionContext> = codexActivity(file);
  scanBackward(file, line => {
    if (!line.includes('"turn_context"')) return false;
    const p = parseJson(line)?.payload;
    if (typeof p?.model !== 'string') return false;
    out.model = p.model;
    if (typeof p.effort === 'string') out.effort = p.effort;
    if (typeof p.cwd === 'string') out.cwd = p.cwd;
    if (typeof p.collaboration_mode?.mode === 'string') out.mode = p.collaboration_mode.mode;
    if (typeof p.approval_policy === 'string') out.approvalPolicy = p.approval_policy;
    if (typeof p.sandbox_policy?.type === 'string') out.sandbox = p.sandbox_policy.type;
    return true;
  });
  scanBackward(file, line => {
    if (!line.includes('"token_count"')) return false;
    const info = parseJson(line)?.payload?.info;
    const used = info?.last_token_usage?.total_tokens;
    const win = info?.model_context_window;
    if (typeof used !== 'number' || typeof win !== 'number' || win <= 0) return false;
    if (used <= win) out.ctxUsed = (used / win) * 100;
    out.detail = `${used.toLocaleString()} / ${win.toLocaleString()} tokens`;
    return true;
  });
  return out;
}

/** Lifecycle events, rather than recent file writes: tool output alone does not mean the turn finished. */
export function codexBusy(file: string): boolean {
  return codexActivity(file).busy;
}

interface CodexActivity { busy: boolean; busySince?: number; activity?: 'compacting'; activitySince?: number }

export function codexActivity(file: string): CodexActivity {
  let activity: CodexActivity = { busy: false };
  let phaseSeen = false;
  scanBackward(file, line => {
    if (!/task_started|task_complete|turn_aborted|final_answer|compact|Compaction/.test(line)) return false;
    const j = parseJson(line);
    if ((j?.type === 'response_item' && j.payload?.type === 'message' && j.payload.role === 'assistant' && j.payload.phase === 'final_answer')
      || (j?.type === 'event_msg' && j.payload?.type === 'item_completed' && j.payload.item?.type === 'AgentMessage' && j.payload.item.phase === 'final_answer')) return true;
    // Some CLI versions persist only the completion. Do not infer an automatic compaction from a high context bar.
    if (!phaseSeen && (j?.type === 'compacted' || j?.type === 'event_msg' && (j.payload?.type === 'context_compacted'
      || ['item_started', 'item_completed'].includes(j.payload?.type) && j.payload?.item?.type === 'ContextCompaction'))) {
      phaseSeen = true;
      if (j.payload?.type === 'item_started') activity = { busy: true, activity: 'compacting', activitySince: toMs(j.payload.started_at_ms) ?? toMs(j.timestamp) };
      return false;
    }
    if (j?.type !== 'event_msg') return false;
    const type = j.payload?.type;
    if (!['task_started', 'task_complete', 'turn_aborted'].includes(type)) return false;
    activity = type === 'task_started' ? { ...activity, busy: true, busySince: toMs(j.payload.started_at) ?? toMs(j.timestamp) } : { busy: false };
    return true;
  });
  return activity;
}

interface LimitReport { left: number; reset?: number; at: number }
interface LimitReports { five?: LimitReport; week?: LimitReport }
const limitsCache = new Map<string, { m: number; size: number; reports: LimitReports }>();

function limitReports(r: Rollout): LimitReports {
  let size: number;
  try { size = fs.statSync(r.file).size; } catch { return {}; }
  const cached = limitsCache.get(r.file);
  // On Windows a writer can keep mtime unchanged while appending, so size matters too.
  if (cached?.m === r.m && cached.size === size) return cached.reports;
  const reports: LimitReports = {};
  scanBackward(r.file, line => {
    if (!line.includes('"rate_limits"')) return false;
    const j = parseJson(line);
    const rl = j?.payload?.type === 'token_count' ? j.payload.rate_limits : undefined;
    if (!rl || typeof rl !== 'object' || (rl.limit_id != null && rl.limit_id !== 'codex')) return false;
    const wins = [rl.primary, rl.secondary].filter(w => w && typeof w === 'object');
    const pick = (minutes: number, fallback: any): LimitReport | undefined => {
      const w = wins.find(w => w.window_minutes === minutes)
        ?? (fallback && fallback.window_minutes == null ? fallback : undefined);
      const left = remaining(w?.used_percent);
      return left === undefined ? undefined : { left, reset: toMs(w.resets_at), at: toMs(j.timestamp) ?? r.m };
    };
    reports.five ??= pick(300, rl.primary);
    reports.week ??= pick(10080, rl.secondary);
    return !!reports.five && !!reports.week;
  }, 4 * 1024 * 1024);
  limitsCache.set(r.file, { m: r.m, size, reports });
  return reports;
}

export function getCodex(folders: string[], focus?: Focus): Snapshot {
  if (!fs.existsSync(CODEX_DIR)) return { available: false };
  const snap: Snapshot = { available: true };
  const recent = rollouts(7);

  const mains = recent.filter(r => meta(r.file).main);
  const cwdOf = (r: Rollout) => meta(r.file).cwd;
  const byId = focus?.sessionId ? mains.find(r => r.id === focus.sessionId)
    ?? rollouts().find(r => r.id === focus.sessionId && meta(r.file).main) : undefined;
  const owned = !!focus?.sessionId || focus?.startedAt !== undefined;
  const focused = byId ?? (focus?.sessionId ? undefined : focus?.startedAt !== undefined ? ownedThread(focus.startedAt, focus.cwd, mains)
    : focus && mains.find(r => { const c = cwdOf(r); return !!(focus.cwd && c && norm(c) === norm(focus.cwd)); }));
  // Rollouts here also come from the ChatGPT desktop app, so an unrelated repo's thread can easily be the
  // newest one. With a workspace open, only its own sessions count; with none, the newest still wins.
  // A terminal of ours whose thread was not found keeps the empty answer: see ownedThread.
  const ws = mains.filter(r => inWorkspace(cwdOf(r), folders));
  const active = focused ?? (owned ? undefined : folders.length ? ws[0] : mains[0]);
  if (active) {
    const cwd = meta(active.file).cwd;
    snap.sessionId = active.id;
    snap.session = threadNames().get(active.id) || (cwd ? path.basename(cwd) : active.id.slice(0, 8));
    snap.ctxUsed = sessionContext(active.file).ctxUsed;
  }

  // Account-wide limits follow the report's timestamp, not the transcript's last write.
  let five: LimitReport | undefined, week: LimitReport | undefined;
  for (const r of recent) {
    const reports = limitReports(r);
    if (reports.five && (!five || reports.five.at > five.at)) five = reports.five;
    if (reports.week && (!week || reports.week.at > week.at)) week = reports.week;
  }
  const files = new Set(recent.map(r => r.file));
  for (const file of limitsCache.keys()) if (!files.has(file)) limitsCache.delete(file);
  const now = Date.now();
  if (five) {
    snap.fiveLeft = five.reset !== undefined && five.reset <= now ? 100 : five.left;
    if (five.reset === undefined || five.reset > now) snap.fiveReset = five.reset;
  }
  if (week) {
    snap.weekLeft = week.reset !== undefined && week.reset <= now ? 100 : week.left;
    if (week.reset === undefined || week.reset > now) snap.weekReset = week.reset;
  }
  if (five || week) {
    snap.limitsAt = Math.min(...[five?.at, week?.at].filter((at): at is number => at !== undefined));
    snap.limitsSource = 'Codex session log';
    snap.limitsStale = now - snap.limitsAt > 3600_000;
  }
  return snap;
}

function threadNames(): Map<string, string> {
  const names = new Map<string, string>();
  let text = '';
  try { text = fs.readFileSync(path.join(CODEX_DIR, 'session_index.jsonl'), 'utf8'); } catch { /* none */ }
  for (const line of text.split('\n')) {
    const j = parseJson(line);
    if (typeof j?.id === 'string' && typeof j.thread_name === 'string') names.set(j.id, j.thread_name);
  }
  return names;
}

/** `codex-tui` is a plain terminal, which says nothing; anything else (the desktop app) is worth showing. */
const sourceOf = (origin?: string) => (!origin || origin === 'codex-tui' ? undefined : origin);

const OPEN_WINDOW_MS = 24 * 3600_000;

/** What a rollout alone decides (context, model); the title (session_index.jsonl) and liveness are asked each time. */
export const codexListCache = new StatCache<ReturnType<typeof sessionContext>>();

/** 'open': active within the last 24 hours, or still loaded in a running Codex process. */
export function listCodexSessions(scope: SessionScope): SessionEntry[] {
  const names = threadNames();
  const since = Date.now() - OPEN_WINDOW_MS;
  const all = (scope === 'archived' ? archivedRollouts() : rollouts()).filter(r => meta(r.file).main);
  // An 'open' listing sees only some of the files: forgetting is for a full one.
  if (scope !== 'open') codexListCache.prune((scope === 'archived' ? ARCHIVED_DIR : SESSIONS_DIR) + path.sep, new Set(all.map(r => r.file)));
  return all
    .map(r => ({ r, live: threadLoaded(r.id) }))
    .filter(({ r, live }) => scope !== 'open' || live || r.m >= since)
    .map(({ r, live }) => {
      const c = codexListCache.get(r.file, r, '', () => sessionContext(r.file));
      return {
        id: r.id, title: names.get(r.id) || fallbackTitle(r.id, meta(r.file).cwd), cwd: c.cwd ?? meta(r.file).cwd,
        mtime: r.m, file: r.file, live, busy: live && !!c.busy, busySince: live && c.busy ? c.busySince : undefined,
        activity: live && c.busy ? c.activity : undefined, activitySince: live && c.busy ? c.activitySince : undefined,
        ctxUsed: c.ctxUsed, contextDetail: c.detail, model: c.model, effort: c.effort, mode: c.mode,
        approvalPolicy: c.approvalPolicy, sandbox: c.sandbox, source: sourceOf(meta(r.file).origin),
      };
    });
}

/** Codex CLI bundled with the OpenAI VS Code extension, else `codex` on PATH. */
export function findCodexExe(extensionPath?: string): string {
  if (extensionPath) {
    const os_ = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform as string];
    const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch as string];
    const p = path.join(extensionPath, 'bin', `${os_}-${arch}`, process.platform === 'win32' ? 'codex.exe' : 'codex');
    if (os_ && arch && fs.existsSync(p)) return p;
  }
  return 'codex';
}

/** Runs `codex delete|archive|unarchive <id>` so Codex's own session index stays consistent. */
export function runCodexOnSession(exe: string, action: 'delete' | 'archive' | 'unarchive', id: string): Promise<void> {
  if (!new RegExp(`^${UUID.source}$`, 'i').test(id)) return Promise.reject(new Error('Invalid session id'));
  if (threadLoaded(id)) return Promise.reject(new Error('Still loaded in a running Codex window; close Codex (or that window) first'));
  // --force: no TTY for codex's own prompt; the user already confirmed in our modal dialog
  const args = action === 'delete' ? ['delete', '--force', id] : [action, id];
  return new Promise((resolve, reject) => {
    // shell only for a bare `codex` (may be a .cmd shim on Windows); id is a validated UUID
    execFile(exe, args, { timeout: 60_000, windowsHide: true, shell: exe === 'codex' && process.platform === 'win32' },
      (err, _out, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve()));
  });
}

/**
 * Codex has no CLI command for this. Its own /rename appends to session_index.jsonl and the newest line wins, so this
 * appends the same line, only while no Codex process has the thread loaded.
 */
export function renameCodexSession(s: SessionEntry, title: string): void {
  if (!new RegExp(`^${UUID.source}$`, 'i').test(s.id)) throw new Error('Invalid session id');
  if (threadLoaded(s.id)) throw new Error('Still loaded in a running Codex window; close Codex (or that window) first');
  appendJsonLine(path.join(CODEX_DIR, 'session_index.jsonl'), { id: s.id, thread_name: title, updated_at: new Date().toISOString() });
}

// Codex records what it injects (instructions, environment, attachments list) as ordinary "user" messages.
const INJECTED = /^\s*(<environment_context|# AGENTS\.md|<external_codex_apps_open_page|# Files mentioned by the user|<\/?image[ >])/;

// A reviewer's briefing: one message of dozens of text blocks quoting the conversation, none of it typed by the user.
const HISTORY_DUMP = /^The following is the Codex agent history/;

interface RawImage { mime: string; data: string }
const dataImage = (url: unknown): RawImage | undefined => {
  const m = typeof url === 'string' ? /^data:([^;,]+);base64,(.*)$/s.exec(url) : null;
  return m ? { mime: m[1], data: m[2] } : undefined;
};

/** Image items of one line: the picture itself, or, with `at`, only where it sits in the file (see lazyImage). */
function imageMaker(at?: { file: string; offset: number }) {
  let n = 0;
  return (r: RawImage): ChatItem => (at
    ? lazyImage(at.file, at.offset, n++, r.mime, line => codexItems([line]))
    : { kind: 'image', mime: r.mime, data: r.data });
}

/** Text and images of a message or tool output: a string, or blocks of `input_text` / `output_text` / `input_image`. */
function blockItems(content: unknown, image: (r: RawImage) => ChatItem, text: (s: string) => ChatItem[]): ChatItem[] {
  if (typeof content === 'string') return text(content);
  const out: ChatItem[] = [];
  for (const b of Array.isArray(content) ? content : []) {
    const img = b?.type === 'input_image' ? dataImage(b.image_url) : undefined;
    if (img) out.push(image(img));
    else if (typeof b?.text === 'string') out.push(...text(b.text));
  }
  return out;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 120);

/** The command a shell was started for (`powershell.exe -NoProfile -Command X`, `bash -lc X`), else the whole line. */
function shellCommand(command: string[]): string {
  const last = command.length - 1;
  return last > 1 && /(?:^|[\\/])(?:powershell|pwsh|cmd|bash|zsh|sh)(?:\.exe)?$/i.test(command[0]) && /^(?:-command|-l?c|\/c)$/i.test(command[last - 1])
    ? command[last] : command.join(' ');
}

/** Function call arguments are a JSON string: a `command` array reads as a shell line, else the first text field. */
function callSummary(args: unknown): string {
  const a = typeof args === 'string' ? parseJson(args) : undefined;
  if (Array.isArray(a?.command)) return oneLine(a.command.join(' '));
  const first = Object.values(a ?? {}).find(v => typeof v === 'string');
  return typeof first === 'string' ? oneLine(first) : '';
}

function questionItems(name: string, args: unknown): ChatItem[] | undefined {
  if (!/(?:^|\.)(request_user_input|request_user_input_async)$/.test(name)) return;
  const input = typeof args === 'string' ? parseJson(args) : args;
  if (!Array.isArray(input?.questions)) return;
  return input.questions.flatMap((q: any): ChatItem[] => {
    const title = typeof q?.title === 'string' ? q.title : typeof q?.question === 'string' ? q.question : '';
    if (!title) return [];
    const options = Array.isArray(q.options) ? q.options.map((o: any, i: number) => {
      const label = typeof o === 'string' ? o : typeof o?.label === 'string' ? o.label : '';
      return label ? `${i + 1}. ${label}${typeof o?.description === 'string' ? ` — ${o.description}` : ''}` : '';
    }).filter(Boolean) : [];
    return [{ kind: 'note', title: 'Question from agent', text: [title, ...options].join('\n') }];
  });
}

/** apply_patch may be called directly or embedded as a string argument in functions.exec. Never execute the input. */
function patchItems(input: unknown): ChatItem[] | undefined {
  if (typeof input !== 'string') return;
  let text = input;
  const args = parseJson(text);
  if (args && typeof args === 'object') text = Object.values(args).filter(v => typeof v === 'string').join('\n');
  // Decode a JSON string literal used by tools.apply_patch("...") inside exec.
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
    const decoded = parseJson(m[0]);
    if (typeof decoded === 'string' && decoded.startsWith('*** Begin Patch')) { text = decoded; break; }
  }
  const patch = /\*\*\* Begin Patch\r?\n[\s\S]*?\*\*\* End Patch/.exec(text)?.[0];
  if (!patch) return;
  const files = [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map(m => m[1].trim());
  if (!files.length) return;
  return [{ kind: 'tool', name: 'apply_patch', summary: files.join(' · ') }, { kind: 'toolResult', text: 'Requested patch\n' + patch }];
}

/** Rollout lines → renderable items. Reasoning, event_msg, turn_context, developer and injected messages are skipped. */
export function codexItems(lines: string[], at?: { file: string; offsets: number[] }): ChatItem[] {
  const out: ChatItem[] = [];
  const result = (s: string): ChatItem[] => (s ? [{ kind: 'toolResult', text: s }] : []);
  for (let li = 0; li < lines.length; li++) {
    const j = parseJson(lines[li]);
    const p = j?.payload;
    const image = imageMaker(at && { file: at.file, offset: at.offsets[li] });
    if (j?.type === 'event_msg') {
      const item = p?.item;
      if (p?.type === 'turn_aborted') {
        out.push({ kind: 'note', title: 'Turn interrupted', text: typeof p.reason === 'string' ? p.reason : '' });
      } else if (['error', 'warning'].includes(p?.type)) {
        const message = typeof p.message === 'string' ? p.message : typeof p.error?.message === 'string' ? p.error.message : '';
        if (message) out.push({ kind: 'note', title: p.type === 'error' ? 'Agent error' : 'Agent warning', text: message });
      } else if (p?.type === 'item_completed' && item?.type === 'FileChange' && item.changes && typeof item.changes === 'object') {
        for (const [file, change] of Object.entries(item.changes) as [string, any][]) {
          const code = typeof change?.unified_diff === 'string' ? change.unified_diff : typeof change?.content === 'string' ? change.content : '';
          out.push({ kind: 'toolResult', text: `Diff · ${file}\n${code || '(No code recorded)'}`,
            ...(item.status === 'failed' ? { error: true } : {}) });
        }
      } else if (p?.type === 'item_completed' && item?.type === 'CommandExecution') {
        const command = typeof item.command === 'string' ? item.command : Array.isArray(item.command) ? item.command.join(' ') : '';
        const status = typeof item.exit_code === 'number' ? `exit ${item.exit_code}` : String(item.status ?? '');
        out.push({ kind: 'note', title: `Ran ${oneLine(Array.isArray(item.command) ? shellCommand(item.command.map(String)) : command)}${status ? ` · ${status}` : ''}`,
          text: [command, typeof item.aggregated_output === 'string' ? item.aggregated_output : ''].filter(Boolean).join('\n\n') });
      } else if (p?.type === 'task_complete') {
        out.push(completedTurn(p.duration_ms, toMs(p.completed_at) ?? j.timestamp));
      }
      continue;
    }
    // The compacted line also carries a copy of the history it replaced: only its mark is shown.
    if (j?.type === 'compacted') out.push({ kind: 'note', title: 'Conversation compacted', text: typeof p?.message === 'string' ? p.message : '' });
    else if (j?.type !== 'response_item') continue;
    else if (p?.type === 'message' && p.role === 'user' && !(Array.isArray(p.content) && HISTORY_DUMP.test(p.content[0]?.text ?? ''))) {
      out.push(...blockItems(p.content, image, s => {
        if (INJECTED.test(s)) return [];
        const hook = /^\s*<hook_prompt[^>]*>([\s\S]*?)<\/hook_prompt>\s*$/.exec(s);
        if (hook) return [{ kind: 'note', title: 'Hook prompt', text: hook[1].trim() }];
        return s.trim() ? [{ kind: 'user', text: s }] : [];
      }));
    } else if (p?.type === 'message' && p.role === 'assistant') {
      out.push(...blockItems(p.content, image, s => (s.trim() ? [{ kind: 'assistant', text: s }] : [])));
    } else if (p?.type === 'function_call' && typeof p.name === 'string') {
      out.push(...(questionItems(p.name, p.arguments) ?? patchItems(p.arguments) ?? [{ kind: 'tool' as const, name: p.name, summary: callSummary(p.arguments),
        ...(typeof p.arguments === 'string' ? { detail: p.arguments } : {}) }]));
    } else if (p?.type === 'custom_tool_call' && typeof p.name === 'string') {
      out.push(...(questionItems(p.name, p.input) ?? patchItems(p.input) ?? [{ kind: 'tool' as const, name: p.name, summary: oneLine(String(p.input ?? '').split('\n')[0]),
        ...(typeof p.input === 'string' ? { detail: p.input } : {}) }]));
    } else if (p?.type === 'function_call_output' || p?.type === 'custom_tool_call_output') {
      // Several text blocks are one result, placed where the first one was.
      const parts = blockItems(p.output, image, s => result(s));
      const texts = parts.filter(i => i.kind === 'toolResult') as Extract<ChatItem, { kind: 'toolResult' }>[];
      for (const t of texts.slice(1)) { texts[0].text += '\n' + t.text; parts.splice(parts.indexOf(t), 1); }
      out.push(...parts);
    }
  }
  return out;
}

/**
 * The turn as recorded: `task_started` … `task_complete` / `turn_aborted` / a final answer. `token_count` is written
 * after every request (sometimes twice): the running total is its key, `last_token_usage` what that request produced.
 */
export const codexTurn = (lines: string[]) => lastTurn(lines, codexLineTurn);

/** The payload type sits near the start of a rollout line: only those lines are parsed. */
const TURN_LINE = /"type":"(?:task_started|task_complete|turn_aborted|token_count|reasoning|function_call|custom_tool_call|function_call_output|custom_tool_call_output|message)"/;

function codexLineTurn(line: string): TurnEvent[] {
  if (!TURN_LINE.test(line.slice(0, 200))) return [];
  const j = parseJson(line);
  const p = j?.payload;
  if (j?.type === 'event_msg') {
    if (p?.type === 'task_started') {
      const at = toMs(p.started_at) ?? toMs(j.timestamp);
      return at === undefined ? [] : [{ start: at }];
    }
    if (p?.type === 'task_complete' || p?.type === 'turn_aborted') return [{ end: true }];
    if (p?.type === 'token_count') {
      const total = p.info?.total_token_usage?.total_tokens, n = p.info?.last_token_usage?.output_tokens;
      return typeof total === 'number' && typeof n === 'number' && Number.isFinite(n) ? [{ key: String(total), tokens: n }] : [];
    }
  } else if (j?.type === 'response_item') {
    if (p?.type === 'reasoning') return [{ step: 'thinking' }];
    if ((p?.type === 'function_call' || p?.type === 'custom_tool_call') && typeof p.name === 'string') return [{ step: 'running ' + p.name }];
    if (p?.type === 'function_call_output' || p?.type === 'custom_tool_call_output') return [{ step: undefined }];
    if (p?.type === 'message' && p.role === 'assistant') return [p.phase === 'final_answer' ? { end: true } : { step: 'writing' }];
  }
  return [];
}

export async function readCodexTranscript(file: string, from = 0): Promise<TranscriptChunk> {
  const { lines, offsets, next } = readLines(file, from);
  return { items: codexItems(lines, { file, offsets }), next, ...turnOf(codexTurn(lines)) };
}

const exe = (ctx: ProviderContext) => findCodexExe(ctx.extensionPath('openai.chatgpt'));

/** Offered when the catalog is unreadable. Codex has no 'minimal' level, whatever its API accepts. */
const FALLBACK_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * The models this account may start, newest first, each with the effort levels it actually accepts.
 * Models Codex hides (retired or internal) are left out, so the panel can only offer working combinations.
 */
function codexModels(): LaunchModel[] {
  const list = readJsonFile(MODELS_CACHE)?.models;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m: any) => typeof m?.slug === 'string' && m.visibility !== 'hide')
    .sort((a: any, b: any) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
    .map((m: any) => ({
      id: m.slug,
      label: typeof m.display_name === 'string' ? m.display_name : undefined,
      detail: typeof m.description === 'string' ? m.description : undefined,
      efforts: (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [])
        .map((l: any) => l?.effort).filter((e: any) => typeof e === 'string'),
    }));
}
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

export const codex: Provider = {
  id: 'codex',
  name: 'Codex',
  watch: [{ path: SESSIONS_DIR, recursive: true, filter: f => f.endsWith('.jsonl') }],
  read: ctx => getCodex(ctx.folders, ctx.focus),
  openSessionsLabel: 'Loaded in Codex or active in the last 24 hours',
  listSessions: (_ctx, scope) => listCodexSessions(scope),
  deleteSession: (s, ctx) => runCodexOnSession(exe(ctx), 'delete', s.id),
  readTranscript: readCodexTranscript,
  queueInput: '\t',
  interruptInput: '\x1b',
  terminal: (ctx, _cwd, resumeId, o = {}) => {
    // `resume` takes no --image; images go with a new session only, other files are named in the prompt.
    const images = resumeId ? [] : (o.files ?? []).filter(f => IMAGE.test(f));
    const others = (o.files ?? []).filter(f => !images.includes(f));
    const bin = exe(ctx);
    return {
      shellPath: bin,
      shellArgs: [
        // The copy bundled with the OpenAI extension carries no complete local package: started interactively it
        // exits 1 with "install a packaged Codex CLI". --no-daemon is the fallback it names, and must precede the
        // subcommand. A standalone `codex` on PATH is complete, so it is left on the daemon.
        ...(bin === 'codex' ? [] : ['--no-daemon']),
        ...(resumeId ? ['resume', resumeId] : []),
        ...(o.model ? ['-c', `model="${o.model}"`] : []),
        ...(o.effort ? ['-c', `model_reasoning_effort="${o.effort}"`] : []),
        ...images.flatMap(f => ['-i', f]),
        // `--` ends the variadic --image list so the prompt is not taken as an image.
        ...(others.length ? ['--', `Relevant files: ${others.join(', ')}`] : []),
      ],
    };
  },
  // Read per panel open, so a catalog Codex refreshes in the background is picked up without a reload.
  get launchChoices(): LaunchChoices { return { models: codexModels(), efforts: FALLBACK_EFFORTS }; },
  panelCommand: 'chatgpt.newCodexPanel',
  slashCommands: [
    { command: '/model', detail: 'Switch model and reasoning effort' },
    { command: '/status', detail: 'Session configuration and token usage' },
    { command: '/ps', detail: 'View background terminals in the native terminal' },
    { command: '/stop', detail: 'Close background terminals through the native CLI' },
    { command: '/approvals', detail: 'What Codex may do without asking' },
    { command: '/compact', detail: 'Summarize the conversation to free context' },
    { command: '/new', detail: 'Start a new conversation' },
    { command: '/resume', detail: 'Switch to another past session' },
    { command: '/rename', detail: 'Rename this thread, so it is easier to find when resuming' },
    { command: '/review', detail: 'Review the working tree' },
    { command: '/diff', detail: 'Git diff including untracked files' },
    { command: '/mcp', detail: 'Configured MCP tools' },
    { command: '/init', detail: 'Create an AGENTS.md for this repo' },
  ],
  // A closed thread only: a thread loaded elsewhere is locked (and the CLI would refuse). Not the daemon either, so
  // closing the panel ends this process and releases the thread.
  direct: (s, ctx, onChange) => new CodexApp(exe(ctx), ['app-server'], { ...process.env, CODEX_HOME: CODEX_DIR },
    s.cwd && fs.existsSync(s.cwd) ? s.cwd : undefined, s.id, onChange),
  renameSession: (s, title) => renameCodexSession(s, title),
  archiveSession: (s, ctx) => runCodexOnSession(exe(ctx), 'archive', s.id),
  unarchiveSession: (s, ctx) => runCodexOnSession(exe(ctx), 'unarchive', s.id),
};
