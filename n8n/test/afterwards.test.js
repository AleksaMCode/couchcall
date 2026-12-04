'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const NOTE = 'request/note-the-request.js';
const CHECK = 'request/check-for-a-release.js';

const SETTINGS = [{ chat_id: 100 }];

const FILM = {
  app: 'Radarr',
  name: 'The Matrix (1999)',
  who_key: 'couchcall:who:movie:603',
  who_value: '{"chat_id":100,"name":"The Matrix (1999)"}',
  movie_id: 12,
};
const SHOW = {
  app: 'Sonarr',
  name: 'Severance (2022) season 2',
  who_key: 'couchcall:who:tv:371980',
  who_value: '{"chat_id":100,"name":"Severance (2022) season 2"}',
  series_id: 7,
  season: 2,
  episode_ids: [202, 203],
};

test('a film request is noted under its TMDB id, with the id Radarr gave it', async () => {
  const [out] = await runNode(NOTE, {
    nodes: {
      Settings: SETTINGS,
      'Lock the request': [{ app: 'Radarr', name: 'The Matrix (1999)' }],
      'Pick the match': [{ movie: { tmdbId: 603 } }],
      'Add the film': [{ id: 12, tmdbId: 603 }],
    },
  });
  assert.deepEqual(out, FILM);
});

test('a TV request is noted under the TVDB id of the show, with the episodes that were asked for', async () => {
  const [out] = await runNode(NOTE, {
    nodes: {
      Settings: SETTINGS,
      'Lock the request': [{ app: 'Sonarr', name: 'Severance (2022) season 2' }],
      'Pick the show': [{ show: { tvdbId: 371980 } }],
      'Choose the episodes': [{ state: 'wait' }, { state: 'ok', series_id: 7, season: 2 }],
      'Check the episodes again': [{ recheck: 'ok', episode_ids: [202, 203] }],
    },
  });
  assert.deepEqual(out, SHOW);
});

const film = (film, queue = [{}]) =>
  runNode(CHECK, { input: queue, nodes: { 'Note the request': [FILM], 'Get the film': [film] } }).then(([out]) => out);
const show = (season, queue = [{}]) =>
  runNode(CHECK, { input: queue, nodes: { 'Note the request': [SHOW], 'Get the season': season } }).then(
    ([out]) => out,
  );
const SEASON = [201, 202, 203].map((id) => ({ id, hasFile: false }));

test('a film that is neither queued nor imported: nothing was found yet', async () => {
  assert.deepEqual(await film({ id: 12, hasFile: false }), {
    found: false,
    reply: "Nothing found yet for The Matrix (1999). Radarr keeps looking, and I'll tell you when a download starts.",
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
      "Nothing found yet for Severance (2022) season 2. Sonarr keeps looking, and I'll tell you when a download starts.",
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
