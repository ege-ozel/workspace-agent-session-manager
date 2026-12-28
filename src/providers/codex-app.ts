// Codex without a terminal: one `codex app-server` process per panel, JSON-RPC as one JSON object per line on stdio.
// Methods and payloads are from `codex app-server generate-ts` (0.164); the API is marked experimental there.
// The app-server writes the same rollout as the terminal, so the panel keeps reading the transcript from disk; this
// only sends (turn/start, turn/steer, turn/interrupt) and answers approvals and questions.
import { spawn, ChildProcess } from 'child_process';
import type { DirectRequest, DirectSession } from '../api';

type Pending = { resolve(v: any): void; reject(e: Error): void };
type Open = DirectRequest & { id: number | string; reply(choice: number | string | undefined): unknown };

const APPROVE = [
  { label: 'Yes, proceed', decision: 'accept' },
  { label: "Yes, and don't ask again this session", decision: 'acceptForSession' },
  { label: 'No', decision: 'decline' },
];

export class CodexApp implements DirectSession {
  state: DirectSession['state'] = 'starting';
  error?: string;
  /** Server requests waiting for the user, oldest first: the panel shows one, each gets its own reply. */
  private queue: Open[] = [];
  private get open(): Open | undefined { return this.queue[0]; }
  private lastDone?: string;
  private exited?: Promise<void>;
  private turnId?: string;
  private proc?: ChildProcess;
  private buf = '';
  private n = 0;
  private readonly calls = new Map<number, Pending>();
  private readonly ready: Promise<void>;
  private closing = false;

  constructor(exe: string, args: string[], env: NodeJS.ProcessEnv, cwd: string | undefined, private readonly thread: string, private readonly changed: () => void) {
    this.ready = this.start(exe, args, env, cwd);
    this.ready.catch(() => {});
  }

  get request(): DirectRequest | undefined {
    if (!this.open) return undefined;
    const { ref, kind, questions, other } = this.open;
    return { ref, kind, questions, other };
  }

  private async start(exe: string, args: string[], env: NodeJS.ProcessEnv, cwd?: string) {
    try {
      // A bare `codex` on Windows is usually npm's codex.cmd, which only a shell can start (as runCodexOnSession does).
      const p = spawn(exe, args, { env, cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], shell: exe === 'codex' && process.platform === 'win32' });
      this.proc = p;
      this.exited = new Promise(r => { p.once('exit', () => r()); p.once('error', () => r()); });
      // A write racing the process's exit fails on the pipe: 'exit' reports it, this only keeps it from throwing.
      p.stdin!.on('error', () => {});
      p.stdout!.setEncoding('utf8').on('data', d => this.data(d));
      p.stderr!.on('data', () => { /* warnings; errors arrive as JSON */ });
      p.on('error', e => this.end('Could not start Codex: ' + e.message));
      p.on('exit', code => this.end(this.closing ? undefined : `Codex stopped (exit ${code ?? '?'}).`));
      await this.call('initialize', { clientInfo: { name: 'workspace-agent-sessions', title: 'Agent Sessions', version: '1' },
        capabilities: { experimentalApi: true, requestAttestation: false } });
      this.write({ method: 'initialized' });
      const r = await this.call('thread/resume', { threadId: this.thread, excludeTurns: true });
      this.status(r?.thread?.status);
    } catch (e) {
      this.end(this.closing ? undefined : 'Could not open this conversation in Codex: ' + (e as Error).message);
      throw e;
    }
  }

  private end(error?: string) {
    if (this.state === 'closed') return;
    if (this.state === 'starting' && !this.closing) this.proc?.stdin?.end();
    this.state = 'closed';
    if (error) this.error = error;
    this.queue = [];
    for (const c of this.calls.values()) c.reject(new Error(error ?? 'closed'));
    this.calls.clear();
    this.changed();
  }

  private write(m: unknown) {
    if (this.proc?.stdin?.writable) this.proc.stdin.write(JSON.stringify(m) + '\n');
  }

  private call(method: string, params: unknown): Promise<any> {
    if (this.state === 'closed') return Promise.reject(new Error(this.error ?? 'Codex is not running.'));
    const id = ++this.n;
    return new Promise((resolve, reject) => { this.calls.set(id, { resolve, reject }); this.write({ id, method, params }); });
  }

  private data(d: string) {
    if (this.state === 'closed') return;
    this.buf += d;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.method === undefined && m.id !== undefined) {
        const c = this.calls.get(m.id);
        this.calls.delete(m.id);
        if (m.error) c?.reject(new Error(String(m.error.message ?? 'error'))); else c?.resolve(m.result);
      } else if (m.id !== undefined) this.serverRequest(m.id, m.method, m.params ?? {});
      else this.notify(m.method, m.params ?? {});
    }
  }

  private status(s: any) {
    if (this.state === 'closed' || !s?.type) return;
    this.state = s.type === 'active' ? 'busy' : 'idle';
    this.changed();
  }

  private notify(method: string, p: any) {
    if (p.threadId && p.threadId !== this.thread) return;
    switch (method) {
      case 'thread/status/changed': this.status(p.status); break;
      case 'turn/started': this.turnId = p.turn?.id; this.error = undefined; this.changed(); break;
      case 'turn/completed':
        this.lastDone = p.turn?.id;
        if (p.turn?.id === this.turnId) this.turnId = undefined;
        if (p.turn?.error?.message) this.error = p.turn.error.message;
        this.changed();
        break;
      case 'error': if (!p.willRetry && p.error?.message) { this.error = p.error.message; this.changed(); } break;
      case 'serverRequest/resolved': this.drop(p.requestId); break;
    }
  }

  private serverRequest(id: number | string, method: string, p: any) {
    const reply = (result: unknown) => { this.write({ id, result }); this.drop(id); };
    const ref = `${method}:${id}`;
    const approval = (question: string, detail?: string) => {
      this.queue.push({ id, ref, kind: 'approval', other: false,
        questions: [{ header: 'Approval', question, options: APPROVE.map((o, i) => ({ label: o.label, description: i === 0 ? detail : undefined })) }],
        reply: c => reply({ decision: typeof c === 'number' ? APPROVE[c]?.decision ?? 'decline' : 'cancel' }) });
      this.changed();
    };
    if (p.threadId && p.threadId !== this.thread) return this.write({ id, error: { code: -32601, message: 'Not this thread' } });
    switch (method) {
      case 'item/commandExecution/requestApproval':
        return approval('Run this command?', [p.command, p.cwd && `in ${p.cwd}`, p.reason].filter(Boolean).join('\n'));
      case 'item/fileChange/requestApproval':
        return approval('Apply these file changes?', [p.reason, p.grantRoot && `Write access under ${p.grantRoot}`].filter(Boolean).join('\n') || undefined);
      case 'item/tool/requestUserInput': {
        const qs: any[] = Array.isArray(p.questions) ? p.questions : [];
        this.queue.push({ id, ref, kind: 'question', other: qs.length === 1 && (qs[0].isOther || !qs[0].options?.length),
          questions: qs.map(q => ({ header: q.header || undefined, question: String(q.question ?? ''),
            options: (q.options ?? []).map((o: any) => ({ label: String(o.label ?? ''), description: o.description || undefined })) })),
          // No answers = "continue with your best judgment" in Codex's own instructions for this tool.
          reply: c => {
            const q = qs[0], text = typeof c === 'number' ? q?.options?.[c]?.label : c;
            reply({ answers: q && text !== undefined && qs.length === 1 ? { [q.id]: { answers: [text] } } : {} });
          } });
        return this.changed();
      }
      default:
        // Permission profiles, MCP forms, auth refresh: the terminal handles those; here they are declined.
        this.write({ id, error: { code: -32601, message: 'Not supported by this client' } });
        this.error = 'Codex asked for something this panel cannot answer yet (' + method + '); it was declined.';
        this.changed();
    }
  }

  async send(text: string) {
    await this.ready;
    const input = [{ type: 'text', text, text_elements: [] }];
    if (this.turnId) {
      const expectedTurnId = this.turnId;
      try { await this.call('turn/steer', { threadId: this.thread, input, expectedTurnId }); return; }
      catch (e) {
        // A refusal alone does not mean the old turn finished.
        if (this.lastDone !== expectedTurnId || this.turnId) throw e;
      }
    }
    const r = await this.call('turn/start', { threadId: this.thread, input });
    // The same stdout chunk can already have ended this turn (a usage limit ends it at once).
    if (r?.turn?.id && r.turn.status === 'inProgress' && r.turn.id !== this.lastDone) this.turnId = r.turn.id;
  }

  async interrupt() {
    await this.ready;
    if (this.turnId) await this.call('turn/interrupt', { threadId: this.thread, turnId: this.turnId });
  }

  answer(ref: string, choice: number | string | undefined): boolean {
    if (!this.open || this.open.ref !== ref) return false;
    this.open.reply(choice);
    return true;
  }

  /** Closing stdin lets Codex end on its own (about 60 ms, seen in QA) and stop what it runs; killing it would not. */
  close() {
    this.closing = true;
    const p = this.proc;
    p?.stdin?.end();
    if (p && p.exitCode === null) setTimeout(() => { if (p.exitCode === null) p.kill(); }, 3000).unref();
    this.end();
    return this.exited ?? Promise.resolve();
  }

  private drop(id: number | string) {
    const at = this.queue.findIndex(o => o.id === id);
    if (at < 0) return;
    this.queue.splice(at, 1);
    this.changed();
  }
}
