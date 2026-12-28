const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-question-'));
const { claude, claudeItems } = require('../out/providers/claude');
const { openQuestion } = require('../out/panel/view-model');

const J = o => JSON.stringify(o);
const ask = (questions, id = 'toolu_q') => J({ type: 'assistant', message: { id: 'msg_q', role: 'assistant', content: [
  { type: 'text', text: 'One question first.' },
  { type: 'tool_use', id, name: 'AskUserQuestion', input: { questions } }] } });
const colour = { question: 'Which colour?', header: 'Colour', multiSelect: false,
  options: [{ label: 'Red', description: 'Warm' }, { label: 'Green' }, { label: 'Blue' }] };

test('missing options cannot shift the selected terminal row', () => {
  const q = openQuestion(claudeItems([ask([{ ...colour, options: [null, ...colour.options] }])]));
  assert.equal(q.pickable, false);
});

test('an unanswered AskUserQuestion is the open question; one single choice is pickable', () => {
  const items = claudeItems([J({ type: 'user', message: { role: 'user', content: 'ask me' } }), ask([colour])]);
  const tool = items.find(i => i.kind === 'tool');
  assert.strictEqual(tool.summary, 'Which colour?');
  const q = openQuestion(items);
  assert.strictEqual(q.ref, items.indexOf(tool));
  assert.strictEqual(q.pickable, true);
  assert.deepStrictEqual(q.questions, [{ question: 'Which colour?', header: 'Colour', multiSelect: false,
    options: [{ label: 'Red', description: 'Warm' }, { label: 'Green' }, { label: 'Blue' }] }]);
});

test('answered, multi-select or several questions: not open / not pickable', () => {
  const answered = claudeItems([ask([colour]), J({ type: 'user', message: { role: 'user', content: [
    { type: 'tool_result', tool_use_id: 'toolu_q', content: 'User has answered your questions: "Which colour?"="Red".' }] } })]);
  assert.strictEqual(openQuestion(answered), undefined);
  assert.strictEqual(openQuestion(claudeItems([ask([{ ...colour, multiSelect: true }])])).pickable, false);
  assert.strictEqual(openQuestion(claudeItems([ask([colour, { ...colour, question: 'Second?' }])])).pickable, false);
  // Another tool after the question, or a malformed one: no open question.
  assert.strictEqual(openQuestion([{ kind: 'tool', name: 'AskUserQuestion', summary: '', detail: '{' }]), undefined);
  assert.strictEqual(openQuestion([...claudeItems([ask([colour])]), { kind: 'tool', name: 'Bash', summary: 'ls' }]), undefined);
  assert.strictEqual(openQuestion(claudeItems([ask([{ question: 'Empty?', options: [] }])])), undefined);
});

test('Claude answer keys: Down per option, then Enter', () => {
  assert.deepStrictEqual(claude.answerKeys(0), ['\r']);
  assert.deepStrictEqual(claude.answerKeys(2), ['\x1b[B', '\x1b[B', '\r']);
  // "Type something" (row = options.length) takes the text before Enter.
  assert.deepStrictEqual(claude.answerKeys(3, 'Mor'), ['\x1b[B', '\x1b[B', '\x1b[B', 'Mor', '\r']);
  assert.strictEqual(claude.sendNowInput, '\x1b');
});

test('a message taken into the running turn (queued_command attachment) is a user item and confirms its delivery', () => {
  const { acknowledge } = require('../out/panel/delivery');
  const prompt = 'Ayrıca dördüncü seçenek gözükmüyor.';
  const items = claudeItems([
    J({ type: 'queue-operation', operation: 'enqueue', content: prompt }),
    J({ type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'human' } } }),
    J({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'from a task', commandMode: 'prompt', origin: { kind: 'task' } } }),
    J({ type: 'attachment', isSidechain: true, attachment: { type: 'queued_command', prompt: 'subagent', commandMode: 'prompt' } }),
  ]);
  assert.deepStrictEqual(items, [{ kind: 'user', text: prompt }]);
  const pending = [{ id: 'a', text: prompt, status: 'agent', after: 0, submittedAt: Date.now() }];
  assert.deepStrictEqual(acknowledge(pending, items, 0), []);
});
