'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'events/address-the-message.js';

const address = async ({ who, allowed = '100,200' } = {}) => {
  const [out] = await runNode(FILE, {
    input: [who === undefined ? {} : { who }],
    nodes: {
      Settings: [{ allowed_chat_ids: allowed }],
      'Read the event': [{ kind: 'grab', text: 'Downloading The Matrix (1999)' }],
    },
  });
  return out;
};

test('the chat that asked is told', async () => {
  const who = JSON.stringify({ chat_id: 555, name: 'The Matrix (1999)' });
  assert.deepEqual(await address({ who }), { send: true, chat_id: 555, text: 'Downloading The Matrix (1999)' });
});

test('with no note of who asked, the first allowed chat is told', async () => {
  for (const who of [undefined, null, '']) {
    assert.deepEqual(await address({ who }), { send: true, chat_id: 100, text: 'Downloading The Matrix (1999)' });
  }
  assert.equal((await address({ allowed: ' , -1001234567890 ,7' })).chat_id, -1001234567890);
});

test('a note that cannot be read counts as no note', async () => {
  assert.equal((await address({ who: 'not json' })).chat_id, 100);
  assert.equal((await address({ who: JSON.stringify({ chat_id: 'abc' }) })).chat_id, 100);
  assert.equal((await address({ who: JSON.stringify(null) })).chat_id, 100);
});

test('with no chat at all, nothing is sent', async () => {
  for (const allowed of ['', null, 'abc', ' , ']) {
    assert.deepEqual(await address({ allowed }), { send: false });
  }
});

test('a failed read of the note stops the workflow instead of using the first allowed chat', () => {
  const file = path.join(__dirname, '..', 'workflows', 'events.json');
  const workflow = JSON.parse(fs.readFileSync(file, 'utf8'));
  const lookup = workflow.nodes.find((node) => node.name === 'Who asked?');
  // With onError set, the step would pass an item without the note on, and
  // the message for the chat that asked would go to the fallback chat.
  assert.equal(lookup.onError, undefined);
  // A key that does not exist must still reach "Address the message".
  assert.equal(lookup.alwaysOutputData, true);
});
