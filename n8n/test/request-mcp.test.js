'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const workflow = require('../workflows/request.json');

// The MCP server has no chat. A request of it comes through a webhook of its
// own, skips the model, and is answered in the response. Nothing of it may
// reach Telegram.

const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
const targets = (name, output = 0) => (workflow.connections[name]?.main[output] ?? []).map((to) => to.node);
const TELEGRAM = 'n8n-nodes-base.telegram';

// --- The fields --------------------------------------------------------------

// What "Check request" makes of the fields the MCP server sent.
const request = async (fields) => {
  const answer = await runNode('request/read-the-fields.js', {
    nodes: { 'Request from MCP': [{ body: { chat_id: 0, message_id: 0, text: '', request: fields } }] },
  });
  const [out] = await runNode('request/check-request.js', { input: answer });
  return out;
};

test('the fields of a film are checked like the answer of the model', async () => {
  assert.deepEqual(await request({ media_type: 'movie', title: ' Metropolis ', year: 1927, resolution: '2160p' }), {
    ok: true,
    request: {
      media_type: 'movie',
      title: 'Metropolis',
      year: 1927,
      season: null,
      episode: null,
      resolution: '2160p',
      language: 'en',
      subtitles: null,
      translate: null,
    },
  });
});

test('the fields of an episode keep the season, the episode and the choice about subtitles', async () => {
  const out = await request({
    media_type: 'tv',
    title: 'Lantern Keeper',
    season: 2,
    episode: 3,
    subtitles: true,
    translate: false,
  });
  assert.equal(out.ok, true);
  assert.deepEqual(
    { ...out.request, title: undefined },
    {
      media_type: 'tv',
      title: undefined,
      year: null,
      season: 2,
      episode: 3,
      resolution: '1080p',
      language: 'en',
      subtitles: true,
      translate: false,
    },
  );
});

test('the rules of a request apply to the fields as well', async () => {
  for (const [fields, reply] of [
    [{ media_type: 'tv', title: 'Lantern Keeper' }, /TV requests need a season/],
    [{ media_type: 'tv', title: 'Lantern Keeper', season: 1, episode: 0 }, /not a valid episode number/],
    [{ media_type: 'movie', title: 'Metropolis', year: 27 }, /not a valid year/],
    [{ media_type: 'music', title: 'Metropolis' }, /couldn't tell what you want/],
    [{ media_type: 'movie', title: '  ' }, /couldn't tell what you want/],
    [{}, /couldn't tell what you want/],
    [null, /couldn't tell what you want/],
    [['Metropolis'], /couldn't tell what you want/],
    ['get me Metropolis', /couldn't tell what you want/],
  ]) {
    const out = await request(fields);
    assert.equal(out.ok, false, JSON.stringify(fields));
    assert.match(out.reply, reply, JSON.stringify(fields));
  }
});

// --- The answer ----------------------------------------------------------------

const answer = async (reply, added) => {
  const [out] = await runNode('request/answer-the-caller.js', {
    input: [reply],
    nodes: added ? { 'Reply: added': [{ reply: 'Added.' }] } : {},
  });
  return out;
};

test('the answer is the reply the chat would get, and says whether something was added', async () => {
  assert.deepEqual(await answer({ reply: 'Added Metropolis (1927). Searching for a release.' }, true), {
    ok: true,
    added: true,
    text: 'Added Metropolis (1927). Searching for a release.',
  });
  assert.deepEqual(await answer({ ok: false, reply: 'Metropolis (1927) is already in the library.' }, false), {
    ok: true,
    added: false,
    text: 'Metropolis (1927) is already in the library.',
  });
  assert.deepEqual(await answer({}, false), { ok: true, added: false, text: '' });
});

// --- Who asked -----------------------------------------------------------------

test('a request of MCP notes "mcp" where a chat would be noted', async () => {
  const who = async (settings) => {
    const [out] = await runNode('request/note-who-asked.js', {
      nodes: {
        Settings: [settings],
        'Lock the request': [{ app: 'Radarr' }],
        'Check request': [{ request: { media_type: 'movie' } }],
        'Pick the match': [{ movie: { tmdbId: 603 } }],
      },
    });
    return out.who_value;
  };
  assert.equal(await who({ chat_id: 0, source: 'mcp' }), 'mcp');
  assert.equal(await who({ chat_id: 100, source: 'chat' }), '100');
});

// --- The connections -------------------------------------------------------------

test('a request of MCP comes through its own webhook and skips the model', () => {
  assert.equal(node('Message from relay').parameters.responseMode, 'onReceived');
  assert.equal(node('Request from MCP').parameters.path, 'couchcall-mcp');
  // What the last step gives is the response. See the test of the commands
  // workflow for why no step answers the webhook by itself.
  assert.equal(node('Request from MCP').parameters.responseMode, 'lastNode');
  assert.deepEqual(
    workflow.nodes.filter(({ type }) => type === 'n8n-nodes-base.respondToWebhook'),
    [],
  );
  assert.deepEqual(node('Request from MCP').credentials, node('Message from relay').credentials);

  assert.deepEqual(targets('Request from MCP'), ['Settings']);
  assert.deepEqual(targets('Message from relay'), ['Settings']);
  assert.deepEqual(targets('Settings'), ['Asked through MCP?']);
  assert.deepEqual(targets('Asked through MCP?', 0), ['Read the fields']);
  // A message of the chat is counted, so a repeated delivery is dropped.
  assert.deepEqual(targets('Asked through MCP?', 1), ['Count this message']);
  assert.deepEqual(targets('Read the fields'), ['Check request']);
});

test('Settings tells a request of MCP by the webhook it came through', () => {
  const { value } = node('Settings').parameters.assignments.assignments.find(({ name }) => name === 'source');
  const read = new Function('$', `return (${value.replace(/^=\{\{|\}\}$/g, '')});`);
  const through = (isExecuted) => read((name) => (name === 'Request from MCP' ? { isExecuted } : {}));
  assert.equal(through(true), 'mcp');
  assert.equal(through(false), 'chat');
});

test('every way to Telegram passes a check that turns a request of MCP away', () => {
  const senders = workflow.nodes.filter(({ type }) => type === TELEGRAM).map(({ name }) => name);
  assert.deepEqual(senders.sort(), ['Send reply', 'Send reply: added']);

  const checks = { 'Send reply': 'Reply to MCP?', 'Send reply: added': 'Added for MCP?' };
  for (const [sender, check] of Object.entries(checks)) {
    // Who leads to the Telegram step, and by which output.
    const leading = Object.entries(workflow.connections).flatMap(([from, { main }]) =>
      main.flatMap((output, index) => ((output ?? []).some((to) => to.node === sender) ? [`${from}:${index}`] : [])),
    );
    assert.deepEqual(leading, [`${check}:1`], sender);

    const [{ leftValue, rightValue, operator }] = node(check).parameters.conditions.conditions;
    assert.deepEqual(operator, { type: 'string', operation: 'equals' });
    assert.equal(leftValue, "={{ $('Settings').first().json.source }}");
    assert.equal(rightValue, 'mcp');
    assert.deepEqual(targets(check, 0), ['Answer the caller']);
  }
  // The answer is the last step: the look after a while is for the chat only.
  assert.equal(workflow.connections['Answer the caller'], undefined);
});

// Its first output is the one for MCP only while the check is "equals".
test('every check for MCP is true only for a call that came through MCP', () => {
  const checks = workflow.nodes.filter(({ type, name }) => type === 'n8n-nodes-base.if' && name.endsWith('MCP?'));
  assert.equal(checks.length, 3);
  for (const { name, parameters } of checks) {
    assert.deepEqual(
      parameters.conditions.conditions.map(({ leftValue, rightValue, operator }) => ({
        leftValue,
        rightValue,
        operator,
      })),
      [
        {
          leftValue: "={{ $('Settings').first().json.source }}",
          rightValue: 'mcp',
          operator: { type: 'string', operation: 'equals' },
        },
      ],
      name,
    );
  }
});
