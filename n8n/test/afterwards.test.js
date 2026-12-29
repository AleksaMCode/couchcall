'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const WHO = 'request/note-who-asked.js';
const NOTE = 'request/note-the-request.js';
const CHECK = 'request/check-for-a-release.js';

const SETTINGS = [{ chat_id: 100 }];

const FILM = {
  app: 'Radarr',
  name: 'Glass Meridian (1999)',
  movie_id: 12,
};
const SHOW = {
  app: 'Sonarr',
  name: 'Lantern Keeper (2022) season 2',
  series_id: 7,
  season: 2,
  episode_ids: [202, 203],
};

// Only steps that ran before anything is added or searched for are read.
const who = async (app, request, nodes) => {
  const [out] = await runNode(WHO, {
    nodes: { Settings: SETTINGS, 'Lock the request': [{ app }], 'Check request': [{ request }], ...nodes },
  });
  return out;
};

test('who asked for a film is noted under its TMDB id', async () => {
  const out = await who('Radarr', { media_type: 'movie' }, { 'Pick the match': [{ movie: { tmdbId: 603 } }] });
  assert.deepEqual(out, {
    who_key: 'couchcall:who:movie:603',
    who_value: '100',
    translate_key: 'couchcall:translate:movie:603',
    translate_value: 'default',
  });
});

test('who asked for TV is noted under the season or the episode, not under the whole show', async () => {
  const show = { 'Pick the show': [{ show: { tvdbId: 371980 } }] };
  const one = await who('Sonarr', { season: 1 }, show);
  const two = await who('Sonarr', { season: 2 }, show);
  // Two chats that ask for different seasons do not replace each other.
  assert.deepEqual(one, {
    who_key: 'couchcall:who:tv:371980:s1',
    who_value: '100',
    translate_key: 'couchcall:translate:tv:371980:s1',
    translate_value: 'default',
  });
  assert.equal(two.who_key, 'couchcall:who:tv:371980:s2');
  const episode = await who('Sonarr', { season: 2, episode: 3 }, show);
  assert.equal(episode.who_key, 'couchcall:who:tv:371980:s2:e3');
});

test('a translation is noted as "asked" when asked for, "off" when declined, otherwise "default"', async () => {
  const film = { 'Pick the match': [{ movie: { tmdbId: 603 } }] };
  assert.equal((await who('Radarr', { translate: true }, film)).translate_value, 'asked');
  assert.equal((await who('Radarr', { translate: false }, film)).translate_value, 'off');
  for (const translate of [null, undefined]) {
    assert.equal((await who('Radarr', { translate }, film)).translate_value, 'default');
  }
  const show = { 'Pick the show': [{ show: { tvdbId: 371980 } }] };
  const episode = await who('Sonarr', { season: 2, episode: 3, translate: false }, show);
  assert.equal(episode.translate_key, 'couchcall:translate:tv:371980:s2:e3');
  assert.equal(episode.translate_value, 'off');
});

test('the translation choice is kept as long as the note, and a failed write stops the request', () => {
  const workflow = JSON.parse(
    require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'workflows', 'request.json'), 'utf8'),
  );
  const write = workflow.nodes.find((node) => node.name === 'Remember the translation choice');
  const note = workflow.nodes.find((node) => node.name === 'Remember who asked');
  assert.equal(write.parameters.keyType, 'string');
  assert.equal(write.parameters.ttl, note.parameters.ttl);
  // Without the stored choice a declined translation would run, and an
  // earlier "off" would outlive a request that allows it. So the request ends
  // before anything is added or searched for, and its lock is released.
  assert.equal(write.onError, 'continueErrorOutput');
  assert.deepEqual(
    workflow.connections['Remember the translation choice'].main[1].map((to) => to.node),
    ['Release the lock'],
  );
});

test('the note is a set of chats, so a second chat is added and does not replace the first', () => {
  const read = (file, name) =>
    JSON.parse(
      require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'workflows', file), 'utf8'),
    ).nodes.find((node) => node.name === name).parameters;
  const write = read('request.json', 'Remember who asked');
  assert.equal(write.keyType, 'sets');
  assert.equal(write.value, '={{ $json.who_value }}');
  assert.equal(write.expire, true);
  assert.equal(read('events.json', 'Who asked?').keyType, 'sets');
});

test('a film request is noted with the id Radarr gave it', async () => {
  const [out] = await runNode(NOTE, {
    nodes: {
      'Lock the request': [{ app: 'Radarr', name: 'Glass Meridian (1999)' }],
      'Add the film': [{ id: 12, tmdbId: 603 }],
    },
  });
  assert.deepEqual(out, FILM);
});

test('a TV request is noted with the episodes that were asked for', async () => {
  const [out] = await runNode(NOTE, {
    nodes: {
      'Lock the request': [{ app: 'Sonarr', name: 'Lantern Keeper (2022) season 2' }],
      'Choose the episodes': [{ state: 'wait' }, { state: 'ok', series_id: 7, season: 2 }],
      'Check the episodes again': [{ recheck: 'ok', episode_ids: [202, 203] }],
    },
  });
  assert.deepEqual(out, SHOW);
});

// The film or the season is what the check receives; the queue was read by the
// step before it.
const film = (film, queue = [{}]) =>
  runNode(CHECK, { input: [film], nodes: { 'Note the request': [FILM], "Get the film's queue": queue } }).then(
    ([out]) => out,
  );
const show = (season, queue = [{}]) =>
  runNode(CHECK, { input: season, nodes: { 'Note the request': [SHOW], "Get the show's queue": queue } }).then(
    ([out]) => out,
  );
const SEASON = [201, 202, 203].map((id) => ({ id, hasFile: false }));

test('a film that is neither queued nor imported: nothing was found yet', async () => {
  assert.deepEqual(await film({ id: 12, hasFile: false }), {
    found: false,
    reply:
      "Nothing found yet for Glass Meridian (1999). Radarr keeps looking, and I'll tell you when a download starts.",
  });
  // Another film in the queue does not count.
  assert.equal((await film({ id: 12, hasFile: false }, [{ id: 5, movieId: 99 }])).found, false);
});

test('a film in the queue, or already imported, was found', async () => {
  assert.deepEqual(await film({ id: 12, hasFile: false }, [{ id: 5, movieId: 12 }]), { found: true });
  assert.deepEqual(await film({ id: 12, hasFile: true }), { found: true });
});

test('a season with none of the wanted episodes queued or imported: nothing was found yet', async () => {
  assert.deepEqual(await show(SEASON), {
    found: false,
    reply:
      "Nothing found yet for Lantern Keeper (2022) season 2. Sonarr keeps looking, and I'll tell you when a download starts.",
  });
  // An episode that was not asked for does not count, queued or imported.
  const other = [{ id: 201, hasFile: true }, ...SEASON.slice(1)];
  assert.equal((await show(other, [{ id: 9, episodeId: 201 }])).found, false);
  // Sonarr answered with no episodes at all.
  assert.equal((await show([{}])).found, false);
});

test('one wanted episode queued or imported is enough', async () => {
  assert.deepEqual(await show(SEASON, [{ id: 9, episodeId: 203 }]), { found: true });
  const imported = [SEASON[0], { id: 202, hasFile: true }, SEASON[2]];
  assert.deepEqual(await show(imported), { found: true });
});

// The order of the steps, read from the workflow file.
const workflow = JSON.parse(
  require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'workflows', 'request.json'), 'utf8'),
);
const next = (name, output = 0) => (workflow.connections[name]?.main[output] ?? []).map((target) => target.node);
const reaches = (from, target, seen = new Set()) => {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return (workflow.connections[from]?.main ?? []).flat().some((step) => reaches(step.node, target, seen));
};

test('who asked is saved before the film is added or the search is started', () => {
  // A download can be reported as soon as Radarr or Sonarr know what to
  // fetch, so the note has to exist by then.
  assert.deepEqual(next('Not requested recently?'), ['Note who asked']);
  assert.deepEqual(next('Note who asked'), ['Remember who asked']);
  assert.deepEqual(next('Remember who asked'), ['Remember the translation choice']);
  assert.deepEqual(next('Remember the translation choice'), ['Radarr or Sonarr?']);
  assert.ok(reaches('Radarr or Sonarr?', 'Add the film'));
  assert.ok(reaches('Radarr or Sonarr?', 'Start the search'));
});

test('the "Added" reply is sent before the wait, on the only path that leads to it', () => {
  // Two branches leaving one step run one after the other, and a wait in the
  // first would hold back the reply in the second.
  assert.deepEqual(next('Reply: added'), ['Added for MCP?']);
  assert.deepEqual(
    workflow.connections['Added for MCP?'].main[1].map((to) => to.node),
    ['Send reply: added'],
  );
  assert.deepEqual(next('Send reply: added'), ['Note the request']);
  assert.ok(reaches('Note the request', 'Wait for a release'));
  const into = Object.keys(workflow.connections).filter((name) =>
    workflow.connections[name].main.flat().some((target) => target.node === 'Wait for a release'),
  );
  assert.deepEqual(into, ['Look again later?']);
});

test('the queue is read before the film or the season, so an import between the two reads is seen', () => {
  // A download that is imported leaves the queue and shows as a file. Reading
  // the file state first and the queue second could miss it in both.
  assert.deepEqual(next('Film or show?', 0), ["Get the film's queue"]);
  assert.deepEqual(next("Get the film's queue"), ['Get the film']);
  assert.deepEqual(next('Get the film'), ['Check for a release']);
  assert.deepEqual(next('Film or show?', 1), ["Get the show's queue"]);
  assert.deepEqual(next("Get the show's queue"), ['Get the season']);
  assert.deepEqual(next('Get the season'), ['Check for a release']);
  // A queue with several entries must not make the second read run several times.
  for (const name of ['Get the film', 'Get the season']) {
    assert.equal(workflow.nodes.find((node) => node.name === name).executeOnce, true);
  }
});

test('a read that fails in the later look is tried again, and then reported as not checked', () => {
  const reads = ["Get the film's queue", 'Get the film', "Get the show's queue", 'Get the season'];
  for (const name of reads) {
    const node = workflow.nodes.find((candidate) => candidate.name === name);
    assert.equal(node.retryOnFail, true, name);
    assert.equal(node.maxTries, 3, name);
    assert.equal(node.onError, 'continueErrorOutput', name);
    // The error output must not end in silence, and not in "Nothing found yet".
    assert.deepEqual(next(name, 1), ['Reply: could not check'], name);
  }
  assert.deepEqual(next('Reply: could not check'), ['Reply to MCP?']);
  const reply = workflow.nodes.find((node) => node.name === 'Reply: could not check');
  const text = reply.parameters.assignments.assignments[0].value;
  assert.match(text, /^=I could not check whether anything was found for /);
  assert.doesNotMatch(text, /Nothing found/);
});
