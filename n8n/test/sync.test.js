'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const CODE_NODE = 'n8n-nodes-base.code';

// Runs a copy of sync.js in a folder of its own, with one workflow made of
// the given Code nodes ({ name: code }) and the given code files.
const sandbox = (t, nodes, files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'couchcall-sync-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(__dirname, '..', 'sync.js'), path.join(dir, 'sync.js'));
  fs.mkdirSync(path.join(dir, 'workflows'));
  fs.mkdirSync(path.join(dir, 'code', 'demo'), { recursive: true });
  const workflow = {
    nodes: Object.entries(nodes).map(([name, jsCode]) => ({ name, type: CODE_NODE, parameters: { jsCode } })),
  };
  const workflowPath = path.join(dir, 'workflows', 'demo.json');
  fs.writeFileSync(workflowPath, `${JSON.stringify(workflow, null, 2)}\n`);
  for (const [name, code] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'code', 'demo', name), code);
  return {
    run: (...args) => spawnSync(process.execPath, [path.join(dir, 'sync.js'), ...args], { cwd: dir, encoding: 'utf8' }),
    workflow: () => fs.readFileSync(workflowPath, 'utf8'),
    file: (name) => fs.readFileSync(path.join(dir, 'code', 'demo', name), 'utf8'),
    files: () => fs.readdirSync(path.join(dir, 'code', 'demo')).sort(),
  };
};

test('sync: copies a code file into its node, and the check then passes', (t) => {
  const box = sandbox(t, { 'Check request': 'return 1;\n' }, { 'check-request.js': 'return 2;\n' });
  assert.equal(box.run('--check').status, 1);
  assert.equal(box.run().status, 0);
  assert.equal(JSON.parse(box.workflow()).nodes[0].parameters.jsCode, 'return 2;\n');
  assert.equal(box.run('--check').status, 0);
});

test('sync: --extract writes a code file for each node', (t) => {
  const box = sandbox(
    t,
    { 'Check request': 'return 1;\n', 'Pick the show': 'return 3;\n' },
    { 'check-request.js': 'return 2;\n' },
  );
  assert.equal(box.run('--extract').status, 0);
  assert.deepEqual(box.files(), ['check-request.js', 'pick-the-show.js']);
  assert.equal(box.file('check-request.js'), 'return 1;\n');
  assert.equal(box.file('pick-the-show.js'), 'return 3;\n');
});

test('sync: two nodes that would share a file stop every mode before anything is written', (t) => {
  for (const mode of [[], ['--extract'], ['--check']]) {
    const box = sandbox(
      t,
      { 'Check request': 'return 1;\n', 'Check request!': 'return 9;\n', 'Pick the show': 'return 3;\n' },
      { 'check-request.js': 'return 2;\n' },
    );
    const before = box.workflow();
    const result = box.run(...mode);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /nodes "Check request" and "Check request!" would share check-request\.js/);
    assert.equal(box.workflow(), before);
    assert.deepEqual(box.files(), ['check-request.js']);
    assert.equal(box.file('check-request.js'), 'return 2;\n');
  }
});

test('sync: a code file that no node uses is reported', (t) => {
  const box = sandbox(
    t,
    { 'Check request': 'return 1;\n' },
    { 'check-request.js': 'return 1;\n', 'old-node.js': 'return 0;\n' },
  );
  const result = box.run('--check');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /old-node\.js belongs to no Code node/);
});
