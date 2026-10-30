// Stands in for `codex app-server` in codex-app.test.js: the same line protocol, scripted replies.
// Every message the client sends is appended to the log file (argv[2]).
const fs = require('fs');
const log = process.argv[2], T = 'thread-1';
const out = m => process.stdout.write(JSON.stringify(m) + '\n');
let buf = '', turn = 0;
process.stdin.setEncoding('utf8').on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    fs.appendFileSync(log, JSON.stringify(m) + '\n');
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'fake' } });
    else if (m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: T, status: { type: 'idle' } } } });
    else if (m.method === 'turn/start') {
      const id = 'turn-' + ++turn;
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } });
      out({ method: 'thread/status/changed', params: { threadId: T, status: { type: 'active', activeFlags: [] } } });
      out({ method: 'turn/started', params: { threadId: T, turn: { id } } });
      const text = m.params.input[0].text;
      if (text === 'ask') out({ id: 'q1', method: 'item/tool/requestUserInput', params: { threadId: T, turnId: id, itemId: 'i',
        questions: [{ id: 'colour', header: 'Colour', question: 'Which colour?', isOther: true, isSecret: false,
          options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] } });
      else if (text === 'run') out({ id: 7, method: 'item/commandExecution/requestApproval', params: { threadId: T, turnId: id, itemId: 'i', command: 'echo hi', cwd: 'C:\\w' } });
      else if (text === 'limit') {
        out({ method: 'error', params: { threadId: T, turnId: id, willRetry: false, error: { message: 'You have hit your usage limit.' } } });
        out({ method: 'turn/completed', params: { threadId: T, turn: { id, status: 'failed', error: { message: 'You have hit your usage limit.' } } } });
        out({ method: 'thread/status/changed', params: { threadId: T, status: { type: 'idle' } } });
      } else if (text === 'two') {
        out({ id: 21, method: 'item/commandExecution/requestApproval', params: { threadId: T, turnId: id, itemId: 'a', command: 'first' } });
        out({ id: 22, method: 'item/commandExecution/requestApproval', params: { threadId: T, turnId: id, itemId: 'b', command: 'second' } });
      } else if (text === 'perm') out({ id: 9, method: 'item/permissions/requestApproval', params: { threadId: T } });
    } else if (m.method === 'turn/steer') out({ id: m.id, result: { turnId: m.params.expectedTurnId } });
    else if (m.method === 'turn/interrupt') {
      out({ id: m.id, result: {} });
      out({ method: 'turn/completed', params: { threadId: T, turn: { id: m.params.turnId, status: 'interrupted' } } });
      out({ method: 'thread/status/changed', params: { threadId: T, status: { type: 'idle' } } });
    } else if (m.id !== undefined && !m.method) {
      // An answer to one of our requests: done, the turn ends.
      out({ method: 'serverRequest/resolved', params: { threadId: T, requestId: m.id } });
      out({ method: 'turn/completed', params: { threadId: T, turn: { id: 'turn-' + turn, status: 'completed' } } });
      out({ method: 'thread/status/changed', params: { threadId: T, status: { type: 'idle' } } });
    }
  }
});
