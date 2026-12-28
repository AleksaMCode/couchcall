'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const workflow = require('../workflows/commands.json');

const run = async (file, options) => (await runNode(`commands/${file}`, options))[0];
const settings = (values) => ({ Settings: [values] });

// --- List the films ---------------------------------------------------------

const FILMS = [
  {
    title: 'The Quiet Orchard',
    sortTitle: 'quiet orchard',
    year: 1972,
    hasFile: true,
    movieFile: { dateAdded: '2026-01-05T10:00:00Z' },
  },
  {
    title: 'Saltmarsh',
    sortTitle: 'saltmarsh',
    year: 2021,
    hasFile: true,
    movieFile: { dateAdded: '2026-03-01T10:00:00Z' },
  },
  { title: 'Copper Sky', sortTitle: 'copper sky', year: 1995, hasFile: true, added: '2026-02-01T10:00:00Z' },
  { title: 'Not Here Yet', sortTitle: 'not here yet', year: 2025, hasFile: false, added: '2026-04-01T10:00:00Z' },
];
const films = (action, count = 0, input = FILMS) =>
  run('list-the-films.js', { input, nodes: settings({ action, count }) });

test('all films with a file are listed by title, without "The"', async () => {
  assert.deepEqual(await films('all'), {
    title: 'Films in the library: 3',
    empty: 'There are no films in the library yet.',
    lines: ['Copper Sky (1995)', 'The Quiet Orchard (1972)', 'Saltmarsh (2021)'],
  });
});

test('a number lists the films whose file arrived last', async () => {
  const out = await films('latest', 2);
  assert.equal(out.title, 'Latest films: 2 of 3');
  assert.deepEqual(out.lines, ['Saltmarsh (2021)', 'Copper Sky (1995)']);
});

test('a number larger than the library lists everything', async () => {
  const out = await films('latest', 500);
  assert.equal(out.title, 'Latest films: 3 of 3');
  assert.equal(out.lines.length, 3);
});

test('count gives only the number of films with a file', async () => {
  const { empty, lines } = await films('count');
  assert.deepEqual({ empty, lines }, { empty: 'Films in the library: 3', lines: [] });
  assert.equal((await films('count', 0, [{}])).empty, 'There are no films in the library yet.');
});

test('a library without films gives no lines', async () => {
  assert.deepEqual((await films('all', 0, [{}])).lines, []);
});

// --- List the shows ---------------------------------------------------------

const season = (seasonNumber, episodeFileCount, totalEpisodeCount) => ({
  seasonNumber,
  statistics: { episodeFileCount, totalEpisodeCount },
});
const show = (id, title, year, seasons, extra = {}) => ({
  id,
  title,
  year,
  seasons,
  statistics: { episodeFileCount: seasons.reduce((sum, { statistics }) => sum + statistics.episodeFileCount, 0) },
  ...extra,
});
const SHOWS = [
  show(1, 'Lantern Keeper', 2022, [season(0, 1, 9), season(1, 8, 8), season(2, 4, 8), season(3, 0, 8)]),
  show(2, 'Captain Orbit (2005)', 2005, [season(1, 6, 6), season(2, 6, 6), season(3, 6, 6), season(5, 6, 6)]),
  show(3, 'Empty Harbour', 2020, [season(1, 0, 6)]),
];
const shows = (action, { count = 0, list = SHOWS, files } = {}) =>
  run('list-the-shows.js', {
    nodes: {
      ...settings({ action, count }),
      'Get the shows': list,
      ...(files ? { 'Get their episode files': files } : {}),
    },
  });

test('all shows with a file are listed with the seasons they have', async () => {
  assert.deepEqual(await shows('all'), {
    title: 'TV shows in the library: 2',
    empty: 'There are no TV shows in the library yet.',
    lines: ['Captain Orbit (2005): S1-S3, S5', 'Lantern Keeper (2022): S1, S2 (4 of 8), specials'],
  });
});

test('a number lists the shows whose latest episode arrived last', async () => {
  const files = [
    { seriesId: 1, dateAdded: '2026-03-01T10:00:00Z' },
    { seriesId: 1, dateAdded: '2026-01-01T10:00:00Z' },
    { seriesId: 2, dateAdded: '2026-02-01T10:00:00Z' },
  ];
  const out = await shows('latest', { count: 1, files });
  assert.equal(out.title, 'Latest TV shows: 1 of 2');
  assert.deepEqual(out.lines, ['Lantern Keeper (2022): S1, S2 (4 of 8), specials']);
});

test('a show whose files could not be read is named, not placed by another day', async () => {
  const list = [SHOWS[0], { ...SHOWS[1], added: '2026-05-01T10:00:00Z' }];
  const files = [{ seriesId: 1, dateAdded: '2026-03-01T10:00:00Z' }, { error: 'timeout' }];
  const out = await shows('latest', { count: 1, list, files });
  assert.equal(out.title, 'Latest TV shows: 1 of 2');
  assert.deepEqual(out.lines, [
    'Lantern Keeper (2022): S1, S2 (4 of 8), specials',
    '\nThis list may be incomplete. Sonarr did not say when the latest episode of these arrived:',
    'Captain Orbit (2005): S1-S3, S5',
  ]);
});

test('when no files could be read, the reply says so and does not call the library empty', async () => {
  const out = await shows('latest', { count: 5, files: [{ error: 'timeout' }, { error: 'timeout' }] });
  assert.deepEqual(out.lines, []);
  assert.match(out.empty, /^Sonarr did not say when/);
});

test('count gives only the number of shows with a file', async () => {
  const { empty, lines } = await shows('count');
  assert.deepEqual({ empty, lines }, { empty: 'TV shows in the library: 2', lines: [] });
  assert.equal((await shows('count', { list: [{}] })).empty, 'There are no TV shows in the library yet.');
});

test('a library without shows gives no lines', async () => {
  assert.deepEqual((await shows('latest', { count: 5, list: [{}] })).lines, []);
});

test('episode files are asked for only for shows that have some', async () => {
  const out = await runNode('commands/shows-with-files.js', { nodes: { 'Get the shows': SHOWS } });
  assert.deepEqual(out, [{ series_id: 1 }, { series_id: 2 }]);
});

// --- List the active downloads ----------------------------------------------

const active = (command, ...pages) =>
  run('list-the-active-downloads.js', { input: pages.map((records) => ({ records })), nodes: settings({ command }) });
const film = (title, extra = {}) => ({
  downloadId: title,
  movie: { title, year: 1995 },
  size: 1000,
  sizeleft: 570,
  timeleft: '00:11:30',
  status: 'downloading',
  ...extra,
});
const episode = (seasonNumber, episodeNumber, extra = {}) => ({
  ...film('PACK', extra),
  movie: undefined,
  series: { title: 'Lantern Keeper', year: 2022 },
  episodeId: seasonNumber * 100 + episodeNumber,
  episode: { seasonNumber, episodeNumber },
});

test('film downloads are listed with how far they are, over all pages', async () => {
  const out = await active('films', [film('Saltmarsh')], [film('Copper Sky', { timeleft: '02:05:00', sizeleft: 900 })]);
  assert.deepEqual(out, {
    title: 'Film downloads: 2',
    empty: 'No film is being downloaded right now.',
    lines: ['Copper Sky (1995): 10%, about 2 h 5 min left', 'Saltmarsh (1995): 43%, about 12 min left'],
  });
});

test('each state of a download is named', async () => {
  for (const [extra, text] of [
    [{ timeleft: '00:00:20' }, '43%, less than a minute left'],
    [{ timeleft: '12.00:00:00' }, '43%'],
    [{ timeleft: undefined, size: 0 }, 'starting'],
    [{ status: 'paused' }, '43%, paused'],
    [{ status: 'warning', errorMessage: 'The download is stalled with no connections' }, '43%, stalled'],
    [{ status: 'queued' }, 'waiting to start'],
    [{ status: 'delay', downloadId: undefined }, 'waiting to start'],
    [{ status: 'downloadClientUnavailable', downloadId: undefined }, 'waiting for the download client'],
    [{ status: 'completed' }, 'downloaded, importing into the library'],
    [{ status: 'failed' }, 'stopped with an error'],
    [
      { status: 'completed', trackedDownloadState: 'importBlocked' },
      'downloaded, but the import needs your help: look at Activity > Queue',
    ],
  ]) {
    assert.deepEqual((await active('films', [film('Saltmarsh', extra)])).lines, [`Saltmarsh (1995): ${text}`]);
  }
});

test('a season pack is one line, a single episode is named', async () => {
  const pack = [1, 2, 3].map((number) => episode(2, number));
  const single = episode(1, 5, { downloadId: 'ONE' });
  assert.deepEqual((await active('tv', [...pack, single])).lines, [
    'Lantern Keeper (2022) S01E05: 43%, about 12 min left',
    'Lantern Keeper (2022) S2: 43%, about 12 min left',
  ]);
  assert.match((await active('tv', [episode(1, 1), episode(2, 1)])).lines[0], /^Lantern Keeper \(2022\) S1, S2:/);
});

test('an empty queue gives no lines', async () => {
  assert.deepEqual(await active('tv', []), {
    title: 'TV downloads: 0',
    empty: 'No TV show is being downloaded right now.',
    lines: [],
  });
});

// --- Write the messages -----------------------------------------------------

const write = async (lines, per_message = 50, title = 'Films in the library: 3') =>
  (
    await runNode('commands/write-the-messages.js', {
      input: [{ title, empty: 'Nothing here.', lines }],
      nodes: settings({ per_message }),
    })
  ).map(({ text }) => text);
const numbered = (count, text = 'Film') => Array.from({ length: count }, (_, index) => `${text} ${index + 1}`);

test('a short list is one message, an empty one says so', async () => {
  assert.deepEqual(await write(['A', 'B', 'C']), ['Films in the library: 3\n\n• A\n• B\n• C']);
  assert.deepEqual(await write([]), ['Nothing here.']);
});

test('a note under a list has no bullet', async () => {
  assert.deepEqual(await write(['A', '\nNot sure about:', 'B'], 50, 'Shows'), ['Shows\n\n• A\n\nNot sure about:\n• B']);
});

test('a long list is split by the number of lines, and loses nothing', async () => {
  const lines = numbered(5);
  assert.deepEqual(await write(lines, 2, 'Films'), [
    'Films (1/3)\n\n• Film 1\n• Film 2',
    'Films (2/3)\n\n• Film 3\n• Film 4',
    'Films (3/3)\n\n• Film 5',
  ]);
  assert.equal((await write(numbered(50))).length, 1);
  assert.equal((await write(numbered(51))).length, 2);
});

test('no message is too long for Telegram, whatever the setting', async () => {
  const lines = numbered(400, 'A title that takes up a good deal of room on the line');
  const messages = await write(lines, 1000);
  assert.ok(messages.length > 1);
  for (const text of messages) assert.ok(text.length <= 4096, String(text.length));
  assert.deepEqual(
    messages.flatMap((text) => text.split('\n').slice(2)),
    lines.map((line) => `• ${line}`),
  );
  const [huge] = await write(['x'.repeat(9000)]);
  assert.ok(huge.length <= 4096 && huge.endsWith('…'));
});

test('a setting that is no number of lines counts as 50', async () => {
  for (const setting of [0, -5, NaN, null, undefined]) {
    assert.equal((await write(numbered(120), setting)).length, 3);
  }
});

// --- The connections --------------------------------------------------------

const targets = (name, output) => workflow.connections[name].main[output].map((to) => to.node);
const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);

// Settings refuses a value that is not a number, and the run would stop there
// without a reply.
test('a LIST_PER_MESSAGE that is no number of lines is 50 before Settings checks it', () => {
  const { value } = node('Settings').parameters.assignments.assignments.find(({ name }) => name === 'per_message');
  const read = new Function('$env', `return (${value.replace(/^=\{\{|\}\}$/g, '')});`);
  for (const LIST_PER_MESSAGE of ['abc', '50 films', '', '0', '-5', undefined]) {
    assert.equal(read({ LIST_PER_MESSAGE }), 50);
  }
  assert.equal(read({ LIST_PER_MESSAGE: '20' }), 20);
});

test('each command is answered by its own branch, and a failed call names the app', () => {
  const branches = [
    ['films list', 'Get the films', 'Radarr'],
    ['films status', 'Get the film queue', 'Radarr'],
    ['tv list', 'Get the shows', 'Sonarr'],
    ['tv status', 'Get the show queue', 'Sonarr'],
  ];
  branches.forEach(([command, first, app], output) => {
    const rule = node('What was asked?').parameters.rules.values[output];
    assert.equal(rule.conditions.conditions[0].rightValue, command);
    assert.deepEqual(targets('What was asked?', output), [first]);
    assert.deepEqual(targets(first, 1), [`Reply: ${app} failed`]);
    assert.deepEqual(targets(`Reply: ${app} failed`, 0), ['Failed for MCP?']);
  });
  assert.deepEqual(targets('Failed for MCP?', 1), ['One at a time']);
});

test('each command and action is matched by its own rule only', () => {
  const { values } = node('What was asked?').parameters.rules;
  const matched = ($json) =>
    values
      .filter(({ conditions }) => {
        const [{ leftValue, rightValue }] = conditions.conditions;
        return new Function('$json', `return (${leftValue.replace(/^=\{\{|\}\}$/g, '')});`)($json) === rightValue;
      })
      .map(({ outputKey }) => outputKey);
  for (const [command, action, rule] of [
    ['films', 'all', 'Films list'],
    ['films', 'latest', 'Films list'],
    ['films', 'count', 'Films list'],
    ['films', 'status', 'Films status'],
    ['tv', 'all', 'TV list'],
    ['tv', 'latest', 'TV list'],
    ['tv', 'count', 'TV list'],
    ['tv', 'status', 'TV status'],
  ]) {
    assert.deepEqual(matched({ command, action }), [rule], `${command} ${action}`);
  }
});

// The MCP server has no chat. What it asks is answered in the response of its
// own webhook, and nothing of it reaches Telegram.
test('a command from MCP is answered in the response, and one from the relay in the chat', () => {
  assert.equal(node('Command from relay').parameters.responseMode, 'onReceived');
  // The response is what the last step gives. A step that answers a webhook
  // by itself must not be used: with one in the workflow, n8n refuses the
  // calls of the relay, whose webhook answers at once.
  assert.equal(node('Command from MCP').parameters.responseMode, 'lastNode');
  assert.deepEqual(
    workflow.nodes.filter(({ type }) => type === 'n8n-nodes-base.respondToWebhook'),
    [],
  );
  assert.equal(node('Command from MCP').parameters.path, 'couchcall-commands-mcp');
  assert.deepEqual(node('Command from MCP').credentials, node('Command from relay').credentials);
  assert.deepEqual(targets('Command from MCP', 0), ['Settings']);

  for (const list of ['List the films', 'List the shows', 'List the active downloads']) {
    assert.deepEqual(targets(list, 0), ['Asked through MCP?']);
  }
  for (const [check, chat] of [
    ['Asked through MCP?', 'Write the messages'],
    ['Failed for MCP?', 'One at a time'],
  ]) {
    const [{ leftValue, rightValue, operator }] = node(check).parameters.conditions.conditions;
    assert.deepEqual(operator, { type: 'string', operation: 'equals' });
    assert.equal(leftValue, "={{ $('Settings').first().json.source }}");
    assert.equal(rightValue, 'mcp');
    assert.deepEqual(targets(check, 0), ['Answer the caller']);
    assert.deepEqual(targets(check, 1), [chat]);
  }
  // The answer is the last step of its path.
  assert.equal(workflow.connections['Answer the caller'], undefined);
});

test('Settings tells a command from MCP by the webhook it came through', () => {
  const { value } = node('Settings').parameters.assignments.assignments.find(({ name }) => name === 'source');
  const read = new Function('$', `return (${value.replace(/^=\{\{|\}\}$/g, '')});`);
  const through = (isExecuted) => read((name) => (name === 'Command from MCP' ? { isExecuted } : {}));
  assert.equal(through(true), 'mcp');
  assert.equal(through(false), 'chat');
});

test('the answer to MCP is the list in one piece, or what went wrong', async () => {
  const answer = (json) => run('answer-the-caller.js', { input: [json] });
  assert.deepEqual(await answer({ title: 'Films in the library: 1', empty: 'None.', lines: ['Metropolis (1927)'] }), {
    ok: true,
    title: 'Films in the library: 1',
    empty: 'None.',
    lines: ['Metropolis (1927)'],
  });
  assert.deepEqual(await answer({ text: "I couldn't reach Radarr." }), { ok: false, text: "I couldn't reach Radarr." });
  assert.deepEqual(await answer({}), { ok: false, text: '' });
});

// Its first output is the one for MCP only while the check is "equals".
test('every check for MCP is true only for a call that came through MCP', () => {
  const checks = workflow.nodes.filter(({ type, name }) => type === 'n8n-nodes-base.if' && name.endsWith('MCP?'));
  assert.equal(checks.length, 2);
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
