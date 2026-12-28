const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const file = path.resolve(__dirname, '../out/panel/panel.js');
const localRequire = createRequire(file);
function setup() {
  let serializer;
  const stub = {
    window: {
      registerWebviewPanelSerializer(type, value) { serializer = value; return { dispose() {} }; },
      createWebviewPanel() { assert.fail('restoration must reuse the native panel'); },
    },
    workspace: { getConfiguration: () => ({ get() {} }) },
    extensions: { getExtension() {} },
    Uri: { joinPath: (base, ...parts) => ({ fsPath: path.join(base.fsPath, ...parts) }) },
  };
  const sandbox = { exports: {}, require: id => id === 'vscode' ? stub : localRequire(id),
    setInterval: () => 1, clearInterval, clearTimeout, setTimeout };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox);
  const ctx = { extensionUri: { fsPath: path.resolve(__dirname, '..') }, globalState: { get: () => 'editor' } };
  const panel = { title: '', active: false, reveal() { assert.fail('must preserve terminal focus'); },
    webview: { asWebviewUri: uri => uri.fsPath, onDidReceiveMessage() {}, postMessage() {}, cspSource: 'local' },
    onDidDispose() {}, dispose() {} };
  return { api: sandbox.exports, ctx, panel, stub, serializer: () => serializer };
}

test('a second tab with the same title restores its own session', async () => {
  const { api, ctx, panel, stub, serializer } = setup();
  const sessions = ['A', 'B'].map(id => ({ id, title: 'Shared', file: path.join(__dirname, 'missing-folder', id), mtime: 0 }));
  const provider = { id: 'test', name: 'Test', readTranscript() {}, async listSessions() { return sessions; } };
  api.registerPanelRestore(ctx, {}, () => provider);
  const restore = (p, id) => serializer().deserializeWebviewPanel(p, { session: { providerId: 'test', id } });
  await restore(panel, 'A');
  stub.TabInputWebview = class { viewType = 'workspaceAgentSessions.sessionPanel'; };
  const group = { tabs: [] };
  group.tabs = sessions.map((_, i) => ({ group, isActive: i === 0, label: 'Shared', input: new stub.TabInputWebview() }));
  stub.window.tabGroups = { all: [group] };
  const second = { ...panel, webview: { ...panel.webview }, reveal() {} };
  stub.ViewColumn = { Beside: -2 };
  stub.commands = { async executeCommand(cmd, index) {
    if (cmd === 'workbench.action.openEditorAtIndex' && index === 1) await restore(second, 'B');
  } };
  try {
    await api.openPanel({}, provider, sessions[1], ctx);
    assert.equal(second.title, 'Shared');
  } finally { api.disposePanels(); }
});
test('reload restores a provider-verified session into its existing panel without taking focus', async () => {
  const { api, ctx, panel, serializer } = setup();
  const session = { id: 'A', title: 'Restored', file: path.resolve(__dirname, 'missing-folder', 'session.jsonl'), mtime: 0 };
  const scopes = [];
  const provider = { id: 'test', name: 'Test', readTranscript() {}, async listSessions(ctx, scope) { scopes.push(scope); return scope === 'all' ? [session] : []; } };
  api.registerPanelRestore(ctx, {}, id => id === 'test' ? provider : undefined);
  await serializer().deserializeWebviewPanel(panel, { session: { providerId: 'test', id: 'A', file: 'untrusted-path' } });
  assert.equal(panel.title, 'Restored');
  assert.equal(panel.webview.options.enableScripts, true);
  assert.match(panel.webview.html, /panel.js/);
  assert.deepEqual(scopes, ['open', 'all']);
  api.disposePanels();
});
test('invalid or missing restored session data is not read as a transcript path', async () => {
  const { api, ctx, panel, serializer } = setup();
  api.registerPanelRestore(ctx, {}, () => undefined);
  await serializer().deserializeWebviewPanel(panel, { session: { providerId: 'missing', id: 'A', file: 'untrusted-path' } });
  assert.match(panel.webview.html, /could not be restored/);
});

test('reopening restores a locally held message as unconfirmed without automatically queuing it', async () => {
  const { api, ctx, panel, serializer } = setup();
  const saved = [{ id: '0123456789abcdef', text: 'keep after panel close', status: 'held', after: 2 }];
  const updates = [];
  ctx.workspaceState = { get(key) { assert.equal(key, 'panelPending.test:A'); return saved; },
    async update(...args) { updates.push(args); } };
  const session = { id: 'A', title: 'Restored', file: path.resolve(__dirname, 'missing-folder', 'session.jsonl'), mtime: 0 };
  const provider = { id: 'test', name: 'Test', readTranscript() {}, async listSessions() { return [session]; } };
  api.registerPanelRestore(ctx, {}, () => provider);
  await serializer().deserializeWebviewPanel(panel, { session: { providerId: 'test', id: 'A' } });
  api.disposePanels();
  assert.equal(updates[0][0], 'panelPending.test:A');
  assert.equal(updates[0][1][0].status, 'unconfirmed');
  assert.equal(updates[0][1][0].reason, 'reload');
  assert.equal(updates[0][1][0].text, 'keep after panel close');
});

test('restoring an empty pending list does not hide newer saved messages', async () => {
  const { api, ctx, panel, serializer } = setup();
  const saved = [{ id: '0123456789abcdef', text: 'keep after panel close', status: 'held', after: 2 }];
  const updates = [];
  ctx.workspaceState = { get: () => saved, async update(...args) { updates.push(args); } };
  const session = { id: 'A', title: 'Restored', file: path.resolve(__dirname, 'missing-folder', 'session.jsonl'), mtime: 0 };
  const provider = { id: 'test', name: 'Test', readTranscript() {}, async listSessions() { return [session]; } };
  api.registerPanelRestore(ctx, {}, () => provider);
  await serializer().deserializeWebviewPanel(panel, { session: { providerId: 'test', id: 'A' }, pending: [] });
  api.disposePanels();
  assert.equal(updates[0][1]?.[0].text, 'keep after panel close');
});
