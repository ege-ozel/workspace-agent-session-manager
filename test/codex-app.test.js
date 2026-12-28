const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { CodexApp } = require('../out/providers/codex-app');

const fake = path.join(__dirname, 'fixtures', 'fake-app-server.js');

test('late approvals cannot reopen a closed connection', () => {
  const app = Object.assign(Object.create(CodexApp.prototype), { state: 'closed', thread: 'thread-1', buf: '', queue: [], changed() {} });
  app.data(JSON.stringify({ id: 1, method: 'item/commandExecution/requestApproval', params: { command: 'echo hi' } }) + '\n');
  assert.strictEqual(app.request, undefined);
});

test('failed startup closes the server input', () => {
  let closed = false;
  const app = Object.assign(Object.create(CodexApp.prototype), {
    state: 'starting', calls: new Map(), changed() {}, proc: { stdin: { end() { closed = true; } } },
  });
  app.end('resume failed');
  assert.ok(closed);
});

test('a rejected steer does not start a second turn while the first is active', async () => {
  const methods = [];
  const app = Object.assign(Object.create(CodexApp.prototype), {
    state: 'busy', turnId: 'one', ready: Promise.resolve(),
    async call(method) {
      methods.push(method);
      if (method === 'turn/steer') throw new Error('turn is not steerable');
    },
  });
  await assert.rejects(app.send('once'), /not steerable/);
  assert.deepStrictEqual(methods, ['turn/steer']);
});
const until = async (f, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (f()) return; await new Promise(r => setTimeout(r, 10)); }
  throw Error('timed out');
};
function open() {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'codex-app-')), 'log.jsonl');
  const app = new CodexApp(process.execPath, [fake, log], process.env, undefined, 'thread-1', () => {});
  const sent = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  return { app, sent };
}

test('resumes the thread, then a message starts a turn and a second one steers it', async () => {
  const { app, sent } = open();
  try {
    await until(() => app.state === 'idle');
    assert.deepStrictEqual(sent().map(m => m.method), ['initialize', 'initialized', 'thread/resume']);
    assert.strictEqual(sent()[2].params.threadId, 'thread-1');
    await app.send('hello');
    await until(() => app.state === 'busy');
    await app.send('also this');
    const steer = sent().find(m => m.method === 'turn/steer');
    assert.strictEqual(steer.params.expectedTurnId, 'turn-1');
    assert.strictEqual(steer.params.input[0].text, 'also this');
    await app.interrupt();
    await until(() => app.state === 'idle');
    assert.strictEqual(sent().find(m => m.method === 'turn/interrupt').params.turnId, 'turn-1');
  } finally { app.close(); }
});

test('a question becomes a request; an option, a typed text or a skip is sent back in its shape', async () => {
  const { app, sent } = open();
  try {
    await app.send('ask');
    await until(() => app.request);
    const q = app.request;
    assert.strictEqual(q.kind, 'question');
    assert.strictEqual(q.other, true);
    assert.deepStrictEqual(q.questions[0].options.map(o => o.label), ['Red', 'Blue']);
    assert.strictEqual(app.answer('stale', 1), false);
    assert.strictEqual(app.answer(q.ref, 1), true);
    assert.strictEqual(app.request, undefined);
    await until(() => sent().some(m => m.id === 'q1'));
    assert.deepStrictEqual(sent().find(m => m.id === 'q1').result, { answers: { colour: { answers: ['Blue'] } } });

    await until(() => app.state === 'idle');
    await app.send('ask');
    await until(() => app.request);
    app.answer(app.request.ref, 'Green-ish');
    await until(() => sent().filter(m => m.id === 'q1').length === 2);
    assert.deepStrictEqual(sent().filter(m => m.id === 'q1')[1].result, { answers: { colour: { answers: ['Green-ish'] } } });

    await until(() => app.state === 'idle');
    await app.send('ask');
    await until(() => app.request);
    app.answer(app.request.ref, undefined);
    await until(() => sent().filter(m => m.id === 'q1').length === 3);
    assert.deepStrictEqual(sent().filter(m => m.id === 'q1')[2].result, { answers: {} });
  } finally { app.close(); }
});

test('a command approval offers yes / yes for the session / no; Esc cancels', async () => {
  const { app, sent } = open();
  try {
    await app.send('run');
    await until(() => app.request);
    assert.strictEqual(app.request.kind, 'approval');
    assert.strictEqual(app.request.other, false);
    assert.match(app.request.questions[0].options[0].description, /echo hi/);
    app.answer(app.request.ref, 1);
    await until(() => sent().some(m => m.id === 7));
    assert.deepStrictEqual(sent().find(m => m.id === 7).result, { decision: 'acceptForSession' });
    await until(() => app.state === 'idle');
    await app.send('run');
    await until(() => app.request);
    app.answer(app.request.ref, undefined);
    await until(() => sent().filter(m => m.id === 7).length === 2);
    assert.deepStrictEqual(sent().filter(m => m.id === 7)[1].result, { decision: 'cancel' });
  } finally { app.close(); }
});

test('errors are kept for the panel; a request it cannot answer is declined, not left hanging', async () => {
  const { app, sent } = open();
  try {
    await app.send('limit');
    await until(() => app.error);
    assert.match(app.error, /usage limit/);
    await until(() => app.state === 'idle');
    await app.send('perm');
    await until(() => sent().some(m => m.id === 9));
    assert.ok(sent().find(m => m.id === 9).error);
    assert.strictEqual(app.request, undefined);
  } finally { app.close(); }
  await until(() => app.state === 'closed');
});

test('a process that cannot start ends closed with the reason', async () => {
  const app = new CodexApp(path.join(os.tmpdir(), 'no-such-codex.exe'), [], process.env, undefined, 'thread-1', () => {});
  await until(() => app.state === 'closed');
  assert.match(app.error, /Could not/);
  await assert.rejects(app.send('x'));
});

test('two requests at once are shown one after the other and each gets its own reply; close waits for the exit', async () => {
  const { app, sent } = open();
  await app.send('two');
  await until(() => app.request && /first/.test(app.request.questions[0].options[0].description));
  app.answer(app.request.ref, 0);
  await until(() => app.request && /second/.test(app.request.questions[0].options[0].description));
  app.answer(app.request.ref, 2);
  await until(() => sent().some(m => m.id === 22));
  assert.deepStrictEqual(sent().filter(m => m.id === 21 || m.id === 22).map(m => m.result.decision), ['accept', 'decline']);
  await app.close();
  assert.strictEqual(app.state, 'closed');
});
