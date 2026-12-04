'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

// A step reads what an earlier step produced with $('Name').first(), .last()
// or .all(). When the earlier step has several outputs and more than one of
// them leads to the reading step, n8n picks one by itself, and it can pick an
// error output that is empty. Such a reference has to name the output:
// $('Name').first(0). This once made every TV request fail at the search.

const DIR = path.join(__dirname, '..', 'workflows');

const ambiguous = (workflow) => {
  const next = (name, output) => (workflow.connections[name]?.main?.[output] ?? []).map((to) => to.node);
  const reaches = (start, target) => {
    const seen = new Set();
    const queue = [...start];
    while (queue.length > 0) {
      const name = queue.shift();
      if (name === target) return true;
      if (seen.has(name)) continue;
      seen.add(name);
      for (const outputs of workflow.connections[name]?.main ?? []) queue.push(...(outputs ?? []).map((to) => to.node));
    }
    return false;
  };
  const found = [];
  for (const reader of workflow.nodes) {
    const text = JSON.stringify(reader.parameters);
    for (const [, quote, source] of text.matchAll(/\$\((\\?["'])((?:(?!\1).)+)\1\)\.(?:first|last|all)\(\)/g)) {
      const name = quote.startsWith('\\') ? source.replace(/\\(.)/g, '$1') : source;
      const outputs = workflow.connections[name]?.main ?? [];
      const leading = outputs.map((_, output) => output).filter((output) => reaches(next(name, output), reader.name));
      if (leading.length > 1)
        found.push(`"${reader.name}" reads $('${name}') without naming one of its outputs ${leading}`);
    }
  }
  return found;
};

for (const file of fs.readdirSync(DIR).filter((name) => name.endsWith('.json'))) {
  test(`${file}: a step read through several of its outputs is read by output number`, () => {
    assert.deepEqual(ambiguous(JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'))), []);
  });
}

test('the check itself finds a reference that n8n would have to guess', () => {
  const workflow = {
    nodes: [
      { name: 'A', parameters: {} },
      { name: 'B', parameters: {} },
      { name: 'C', parameters: { value: "={{ $('A').first().json.x }}", jsCode: 'return $("A").all();' } },
      { name: 'D', parameters: { value: "={{ $('A').first(0).json.x }}" } },
    ],
    connections: {
      A: { main: [[{ node: 'B' }], [{ node: 'C' }]] },
      B: { main: [[{ node: 'C' }, { node: 'D' }]] },
    },
  };
  assert.deepEqual(ambiguous(workflow), [
    '"C" reads $(\'A\') without naming one of its outputs 0,1',
    '"C" reads $(\'A\') without naming one of its outputs 0,1',
  ]);
});
