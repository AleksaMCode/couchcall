'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'request/check-the-episodes-again.js';

// Season 2 of a show with ids 201..205; "files" lists episode numbers.
const season = (files = []) =>
  Array.from({ length: 5 }, (_, index) => ({
    id: 201 + index,
    seasonNumber: 2,
    episodeNumber: index + 1,
    hasFile: files.includes(index + 1),
  }));

// What "Choose the episodes" decided before the request waited for the show.
const recheck = async ({ episode = null, episodes = season() } = {}) => {
  const name = `Lantern Keeper (2022) ${episode ? `S02E0${episode}` : 'season 2'}`;
  const [out] = await runNode(FILE, {
    input: episodes,
    nodes: {
      'Check request': [{ request: { season: 2, episode } }],
      'Pick the show': [{ name: 'Lantern Keeper (2022)' }],
      'Choose the episodes': [{ state: 'ok', name, series_id: 7, season: 2, whole_season: !episode }],
    },
  });
  return out;
};

test('a season is searched with the search that skips downloaded episodes when it runs', async () => {
  assert.deepEqual(await recheck(), {
    recheck: 'ok',
    episode_ids: [201, 202, 203, 204, 205],
    command: { name: 'MissingEpisodeSearch', seriesId: 7, monitored: true },
  });
});

test('an episode imported while waiting is not monitored again', async () => {
  assert.deepEqual(await recheck({ episodes: season([1]) }), {
    recheck: 'ok',
    episode_ids: [202, 203, 204, 205],
    command: { name: 'MissingEpisodeSearch', seriesId: 7, monitored: true },
  });
});

test('a season that is complete by now leaves nothing to fetch', async () => {
  assert.deepEqual(await recheck({ episodes: season([1, 2, 3, 4, 5]) }), {
    recheck: 'done',
    reply: 'Lantern Keeper (2022) season 2 is already in the library.',
  });
});

test('one episode: still missing, it is searched for', async () => {
  assert.deepEqual(await recheck({ episode: 3, episodes: season([1]) }), {
    recheck: 'ok',
    episode_ids: [203],
    command: { name: 'EpisodeSearch', episodeIds: [203] },
  });
});

test('one episode: imported while waiting, nothing is left to fetch', async () => {
  assert.deepEqual(await recheck({ episode: 3, episodes: season([3]) }), {
    recheck: 'done',
    reply: 'Lantern Keeper (2022) S02E03 is already in the library.',
  });
});

test('what was chosen is no longer listed: the request stops, and the reply says why', async () => {
  assert.deepEqual(await recheck({ episodes: [{}] }), {
    recheck: 'fail',
    reply: 'Sonarr no longer lists any episode of Lantern Keeper (2022) season 2. Ask again to retry.',
  });
  assert.deepEqual(await recheck({ episode: 9 }), {
    recheck: 'fail',
    reply: 'Sonarr no longer lists episode 9 of Lantern Keeper (2022) season 2. Ask again to retry.',
  });
});

test('episodes of other seasons in the list are ignored', async () => {
  const other = { id: 999, seasonNumber: 3, episodeNumber: 1, hasFile: true };
  assert.deepEqual((await recheck({ episodes: [...season(), other] })).episode_ids, [201, 202, 203, 204, 205]);
});

test('no search that also looks for better copies of a whole season is ever sent', async () => {
  // SeasonSearch considers episodes that got a file after this check.
  const code = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'code', FILE), 'utf8');
  assert.ok(!/name: 'SeasonSearch'/.test(code));
  assert.ok(!/name: 'SeasonSearch'/.test(JSON.stringify(require('../workflows/request.json'))));
});
