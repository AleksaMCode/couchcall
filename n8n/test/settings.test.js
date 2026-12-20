// The Settings nodes refuse a value that is not a number, and the run would
// stop there without a reply. A number from .env that cannot be read must
// therefore be replaced by its default in the expression itself.

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const FOLDER = path.join(__dirname, '..', 'workflows');
// The same as in compose.yaml, which is not there when CI runs the tests.
const DEFAULTS = {
  VALKEY_PORT: 6379,
  LOCK_TTL_SECONDS: 3600,
  NOTHING_FOUND_MINUTES: 10,
  MIN_FREE_GB_FILM: 30,
  MIN_FREE_GB_SHOW: 60,
  DOWNLOAD_STALLED_MINUTES: 15,
  SUBTITLE_TRANSLATE_WAIT_MINUTES: 5,
  SUBTITLE_TRANSLATE_ENTRIES_PER_CALL: 300,
  LIST_PER_MESSAGE: 50,
};

// Every number that a Settings node reads from the environment.
const numbers = fs
  .readdirSync(FOLDER)
  .filter((file) => file.endsWith('.json'))
  .flatMap((file) => JSON.parse(fs.readFileSync(path.join(FOLDER, file), 'utf8')).nodes)
  .filter((node) => node.name === 'Settings')
  .flatMap((node) => node.parameters.assignments.assignments)
  .filter(({ type, value }) => type === 'number' && value.includes('$env.'))
  .map(({ value }) => {
    const [, variable] = /\$env\.(\w+)/.exec(value);
    const code = new Function('$env', `return (${value.replace(/^=\{\{|\}\}$/g, '')});`);
    return { variable, read: (text) => code({ [variable]: text }) };
  });
const reader = (name) => numbers.find(({ variable }) => variable === name).read;

test('a number that cannot be read is replaced by its default', () => {
  assert.deepEqual(numbers.map(({ variable }) => variable).sort(), Object.keys(DEFAULTS).sort());
  for (const { variable, read } of numbers) {
    for (const text of ['abc', '10 minutes', undefined]) assert.equal(read(text), DEFAULTS[variable], variable);
    assert.equal(read('7'), 7, variable);
  }
});

test('0 and less still turn off what can be turned off', () => {
  for (const name of ['MIN_FREE_GB_FILM', 'MIN_FREE_GB_SHOW', 'NOTHING_FOUND_MINUTES', 'DOWNLOAD_STALLED_MINUTES']) {
    assert.equal(reader(name)('0'), 0, name);
    assert.equal(reader(name)('-1'), -1, name);
  }
});

test('the lock lasts a whole number of seconds, which is all Valkey takes', () => {
  const read = reader('LOCK_TTL_SECONDS');
  assert.equal(read('90.5'), 90);
  for (const text of ['0', '-5', '0.5']) assert.equal(read(text), 3600);
});
