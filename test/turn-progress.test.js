const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Before the providers are loaded, so they never look at the real ~/.claude / ~/.codex.
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-turn-'));
process.env.CODEX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-turn-'));
const { claudeTurn } = require('../out/providers/claude');
const { codexTurn } = require('../out/providers/codex');
const { applyTurn, turnTokens } = require('../out/transcript');

const J = o => JSON.stringify(o);
const run = events => applyTurn({ tokens: {} }, events);

test('Claude: a typed prompt starts the turn, repeated block lines of one message count once', () => {
  const lines = [
    J({ type: 'user', timestamp: '2026-10-29T10:00:00Z', message: { content: 'fix the bug' } }),
    J({ type: 'assistant', message: { id: 'm1', usage: { output_tokens: 120 }, content: [{ type: 'thinking', thinking: '' }] } }),
    J({ type: 'assistant', message: { id: 'm1', usage: { output_tokens: 120 }, content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }),
  ];
  const s = run(claudeTurn(lines));
  assert.strictEqual(s.since, Date.parse('2026-10-29T10:00:00Z'));
  assert.strictEqual(turnTokens(s), 120);
  assert.strictEqual(s.step, 'running Bash');
});

test('Claude: tool results, injected text and slash commands do not start a turn; turn_duration ends it', () => {
  const start = J({ type: 'user', timestamp: '2026-10-29T10:00:00Z', message: { content: 'go' } });
  const events = claudeTurn([
    start,
    J({ type: 'assistant', message: { id: 'm1', usage: { output_tokens: 50 }, content: [{ type: 'tool_use', name: 'Read', input: {} }] } }),
    J({ type: 'user', timestamp: '2026-10-29T10:00:05Z', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    J({ type: 'user', timestamp: '2026-10-29T10:00:06Z', message: { content: '<system-reminder>x</system-reminder>' } }),
    J({ type: 'assistant', message: { id: 'm2', usage: { output_tokens: 30 }, content: [{ type: 'text', text: 'done' }] } }),
  ]);
  const s = run(events);
  assert.strictEqual(s.since, Date.parse('2026-10-29T10:00:00Z'));
  assert.strictEqual(turnTokens(s), 80);
  assert.strictEqual(s.step, 'writing');
  const ended = applyTurn(s, claudeTurn([J({ type: 'system', subtype: 'turn_duration', durationMs: 9000 })]));
  assert.strictEqual(ended.since, undefined);
  assert.strictEqual(turnTokens(ended), 0);
  assert.strictEqual(run(claudeTurn([J({ type: 'user', timestamp: '2026-10-29T10:00:00Z', message: { content: '<command-name>/clear</command-name>' } })])).since, undefined);
});

test('Claude: sidechain (subagent) lines are not the main turn', () => {
  const s = run(claudeTurn([J({ type: 'user', isSidechain: true, timestamp: '2026-10-29T10:00:00Z', message: { content: 'sub' } })]));
  assert.strictEqual(s.since, undefined);
});

test('Codex: task_started … token_count (deduplicated by running total) … task_complete', () => {
  const tc = (total, out) => J({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: total }, last_token_usage: { output_tokens: out } } } });
  const events = codexTurn([
    J({ type: 'event_msg', timestamp: '2026-10-29T10:00:00Z', payload: { type: 'task_started', started_at: 1793268000 } }),
    J({ type: 'response_item', payload: { type: 'reasoning' } }),
    tc(1000, 200), tc(1000, 200),
    J({ type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{}' } }),
    tc(2500, 300),
  ]);
  const s = run(events);
  assert.strictEqual(s.since, 1793268000 * 1000);
  assert.strictEqual(turnTokens(s), 500);
  assert.strictEqual(s.step, 'running shell');
  assert.strictEqual(run(codexTurn([J({ type: 'response_item', payload: { type: 'function_call_output', output: '' } })])).step, undefined);
  const ended = applyTurn(s, codexTurn([J({ type: 'event_msg', payload: { type: 'task_complete' } })]));
  assert.strictEqual(ended.since, undefined);
});

test('applyTurn: chunks combine across reads, a new start drops the earlier counts', () => {
  let s = run([{ start: 1 }, { key: 'a', tokens: 10 }]);
  s = applyTurn(s, [{ key: 'a', tokens: 40 }, { step: 'thinking' }]);
  assert.deepStrictEqual([s.since, turnTokens(s), s.step], [1, 40, 'thinking']);
  s = applyTurn(s, [{ start: 2 }]);
  assert.deepStrictEqual([s.since, turnTokens(s), s.step], [2, 0, undefined]);
});

test('only the lines after the last start or end decide the turn (read backwards, older turns unparsed)', () => {
  const { lastTurn } = require('../out/transcript');
  const parsed = [];
  const events = lastTurn(['a', 'b', 'c', 'd'], line => {
    parsed.push(line);
    return { a: [{ start: 1 }, { key: 'x', tokens: 5 }], b: [{ end: true }], c: [{ start: 3 }], d: [{ key: 'y', tokens: 7 }, { step: 'thinking' }] }[line];
  });
  assert.deepStrictEqual(parsed, ['d', 'c']);
  assert.deepStrictEqual(events, [{ start: 3 }, { key: 'y', tokens: 7 }, { step: 'thinking' }]);
  const s = applyTurn(run([{ start: 1 }, { key: 'x', tokens: 99 }]), events);
  assert.deepStrictEqual([s.since, turnTokens(s), s.step], [3, 7, 'thinking']);
});

test('Claude: bookkeeping lines are skipped before decoding, offsets of the other lines stay right', () => {
  const { readClaudeTranscript } = require('../out/providers/claude');
  const { readLineAt } = require('../out/transcript');
  const f = path.join(process.env.CLAUDE_CONFIG_DIR, 'skip.jsonl');
  const user = J({ parentUuid: null, type: 'user', timestamp: '2026-10-29T10:00:00Z', message: { content: 'hello' } });
  fs.writeFileSync(f, [J({ type: 'api-request-blob', message: { content: 'hello' } }), J({ type: 'last-prompt' }), user, ''].join('\n'));
  return readClaudeTranscript(f, 0).then(async c => {
    assert.deepStrictEqual(c.items, [{ kind: 'user', text: 'hello' }]);
    assert.deepStrictEqual(c.turn, [{ start: Date.parse('2026-10-29T10:00:00Z') }]);
    const { readLines } = require('../out/transcript');
    const r = readLines(f, 0, /^\{"type":"(?!user"|assistant"|system")/);
    assert.deepStrictEqual(r.lines, [user]);
    assert.strictEqual(await readLineAt(f, r.offsets[0]), user);
  });
});
