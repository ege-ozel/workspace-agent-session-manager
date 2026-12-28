const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { preferredView } = require('../out/panel/preference');
const source = fs.readFileSync(require.resolve('../out/extension'), 'utf8');

test('the palette hides the row-only terminal restart command', () => {
  const menus = require('../package.json').contributes.menus;
  const command = 'workspaceAgentSessions.restartSession';
  assert.ok(menus['view/item/context'].some(m => m.command === command));
  assert.ok(menus.commandPalette.some(m => m.command === command && m.when === 'false'));
});

test('README includes shell-hosted Claude in panel delivery', () => {
  const readme = fs.readFileSync(require.resolve('../README.md'), 'utf8');
  assert.match(readme, /message box[^\n]+Claude[^\n]+shell/i);
});
const start = source.indexOf('async function openConversation('), end = source.indexOf('\nconst BAR =', start);
assert.ok(start >= 0 && end > start);

function fixture() {
  const calls = [], s = { id: 'A', title: 'Title', cwd: '/repo', live: true }, e = { p: { id: 'test', readTranscript() {}, terminal() {} } };
  let choice = 'panel', terminal, held = false;
  const scope = { preference_1: { preferredView }, sessionViews: { 'test:A': 'terminal' }, panelHost: {}, extCtx: {},
    vscode: { window: { showInformationMessage() { calls.push(['info']); }, async showQuickPick(items) { calls.push(['pick', items.map(i => i.view)]); return items.find(i => i.view === choice); } } },
    panel_1: { openPanel() { calls.push(['panel']); }, directPanel: () => held && { reveal() { calls.push(['reveal panel']); } } },
    windowTerminalFor: () => terminal,
    rememberView: (provider, id, view) => { scope.sessionViews[`${provider}:${id}`] = view; },
    launch() { calls.push(['launch']); }, showDetails() { calls.push(['details']); } };
  // heldByPanel is the real one, cut from the same build output.
  const held0 = source.indexOf('function heldByPanel('), held1 = source.indexOf('\nfunction launch(', held0);
  assert.ok(held0 >= 0 && held1 > held0);
  vm.runInNewContext(source.slice(start, end) + source.slice(held0, held1) + '\nthis.open = openConversation;', scope);
  return { scope, calls, s, e, choose: value => choice = value, terminal: value => terminal = value, hold: () => held = true };
}

test('Projects asks on every open and lists the last choice first', async () => {
  const f = fixture();
  await f.scope.open(f.e, f.s, true);
  await f.scope.open(f.e, f.s, true);
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)), [['pick', ['terminal', 'panel']], ['panel'], ['pick', ['panel', 'terminal']], ['panel']]);
});

test('cancelling the view picker opens nothing and leaves the saved choice intact', async () => {
  const f = fixture(); f.choose(undefined);
  await f.scope.open(f.e, f.s, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.scope.sessionViews['test:A'], 'terminal');
});

test('an explicit terminal choice reuses a connected terminal, or resumes a live session here', async () => {
  const f = fixture(); f.choose('terminal');
  f.terminal({ show() { f.calls.push(['show']); } });
  await f.scope.open(f.e, f.s, true);
  assert.equal(f.calls.at(-1)[0], 'show');
  f.terminal(undefined);
  await f.scope.open(f.e, f.s, true);
  assert.equal(f.calls.at(-1)[0], 'launch');
});

test('other entry points retain the saved choice without an extra picker or duplicate live process', async () => {
  const f = fixture();
  await f.scope.open(f.e, f.s);
  assert.deepEqual(f.calls, [['details']]);
});

test('a session its panel runs without a terminal is not resumed in a terminal as well', async () => {
  const f = fixture(); f.choose('terminal'); f.hold();
  await f.scope.open(f.e, f.s, true);
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)).slice(1), [['reveal panel'], ['info']]);
});

test('the default context windows cover the current Claude models', () => {
  const windows = require('../package.json').contributes.configuration.properties['workspaceAgentSessions.claudeContextWindows'].default;
  for (const model of ['claude-haiku-5-5', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2']) {
    assert.equal(windows[Object.keys(windows).filter(k => model.startsWith(k)).sort((a, b) => b.length - a.length)[0]], 1_000_000, model);
  }
});
