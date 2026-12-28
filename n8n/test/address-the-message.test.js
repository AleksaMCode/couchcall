'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'events/address-the-message.js';

// "who" is what the lookup returned for each key of the event.
const address = ({ who = [[]], allowed = '100,200' } = {}) =>
  runNode(FILE, {
    input: who.map((chats) => (chats === undefined ? {} : { who: chats })),
    nodes: {
      Settings: [{ allowed_chat_ids: allowed }],
      'Read the event': [{ kind: 'grab', text: 'Downloading Glass Meridian (1999)' }],
    },
  });
const TEXT = 'Downloading Glass Meridian (1999)';

test('the chat that asked is told', async () => {
  assert.deepEqual(await address({ who: [['555']] }), [{ send: true, chat_id: 555, text: TEXT }]);
});

test('every chat that asked is told once, also when several notes name it', async () => {
  // The season was asked for by 555 and 777, one of its episodes by 777 and 888.
  const out = await address({ who: [['555', '777'], ['777', '888'], []] });
  assert.deepEqual(
    out.map((item) => item.chat_id),
    [555, 777, 888],
  );
  assert.ok(out.every((item) => item.send === true && item.text === TEXT));
});

test('with no note of who asked, the first allowed chat is told', async () => {
  for (const who of [[[]], [undefined], [null], [[], []]]) {
    assert.deepEqual(await address({ who }), [{ send: true, chat_id: 100, text: TEXT }]);
  }
  assert.equal((await address({ allowed: ' , -1001234567890 ,7' }))[0].chat_id, -1001234567890);
  // An entry that is not a chat id is passed over, not taken as the first.
  assert.equal((await address({ allowed: 'bad,200' }))[0].chat_id, 200);
  assert.equal((await address({ allowed: '0, 1.5 ,abc, 300 ,400' }))[0].chat_id, 300);
});

test('a note that cannot be read as a chat counts as no note', async () => {
  assert.equal((await address({ who: [['abc', '0', '']] }))[0].chat_id, 100);
  assert.equal((await address({ who: ['not a list'] }))[0].chat_id, 100);
  // One usable chat among them is enough.
  assert.deepEqual(
    (await address({ who: [['abc', '-42']] })).map((item) => item.chat_id),
    [-42],
  );
});

test('what only MCP asked for is told to no chat, not even the first allowed one', async () => {
  assert.deepEqual(await address({ who: [['mcp']] }), [{ send: false }]);
  // The season was asked for through MCP, and nobody asked for the episode.
  assert.deepEqual(await address({ who: [['mcp'], []] }), [{ send: false }]);
});

test('a chat that asked for the same thing as MCP is still told', async () => {
  assert.deepEqual(await address({ who: [['mcp', '555']] }), [{ send: true, chat_id: 555, text: TEXT }]);
  assert.deepEqual(await address({ who: [['mcp'], ['777']] }), [{ send: true, chat_id: 777, text: TEXT }]);
});

test('with no chat at all, nothing is sent', async () => {
  for (const allowed of ['', null, 'abc', ' , ']) {
    assert.deepEqual(await address({ allowed }), [{ send: false }]);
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
