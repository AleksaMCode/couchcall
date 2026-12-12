'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode, fixture } = require('./helpers');

const FILE = 'events/read-the-event.js';

const read = async (body) => {
  const [out] = await runNode(FILE, { nodes: { 'Event from Radarr or Sonarr': [{ body }] } });
  return out;
};

const LANTERN_KEEPER = { id: 2, title: 'Lantern Keeper', tvdbId: 371980, year: 2022 };
const MERIDIAN = { id: 1, title: 'Glass Meridian', year: 1999, tmdbId: 603 };
const episodes = (season, ...numbers) =>
  numbers.map((episodeNumber) => ({ id: episodeNumber, seasonNumber: season, episodeNumber }));

// The two fixtures are what Sonarr 4.0.20 and Radarr 7.0.3 really send when
// "Test" is pressed in Settings > Connect.
test('the connection test of Sonarr and of Radarr is answered, for no request in particular', async () => {
  assert.deepEqual(await read(fixture('events/sonarr-test.json')), {
    kind: 'test',
    app: 'Sonarr',
    who_key: null,
    text: 'Sonarr can reach Couchcall. Its downloads will be reported here.',
  });
  assert.deepEqual(await read(fixture('events/radarr-test.json')), {
    kind: 'test',
    app: 'Radarr',
    who_key: null,
    text: 'Radarr can reach Couchcall. Its downloads will be reported here.',
  });
});

test('a grabbed film: the release and its size, under the key of the film', async () => {
  const out = await read({
    eventType: 'Grab',
    movie: MERIDIAN,
    release: { releaseTitle: 'Glass.Meridian.1999.1080p.BluRay.x264-GRP', size: 8804682957 },
  });
  assert.deepEqual(out, {
    kind: 'grab',
    app: 'Radarr',
    who_key: 'couchcall:who:movie:603',
    text: 'Downloading Glass Meridian (1999): Glass.Meridian.1999.1080p.BluRay.x264-GRP (8.2 GB)',
  });
});

test('a film whose id is only in "remoteMovie" still gets its key', async () => {
  const out = await read({ eventType: 'Grab', movie: { ...MERIDIAN, tmdbId: 0 }, remoteMovie: { tmdbId: 603 } });
  assert.equal(out.who_key, 'couchcall:who:movie:603');
  assert.equal(out.text, 'Downloading Glass Meridian (1999)');
});

test('sizes below one gigabyte are given in megabytes', async () => {
  const out = await read({ eventType: 'Grab', movie: MERIDIAN, release: { releaseTitle: 'x', size: 734003200 } });
  assert.match(out.text, /\(700 MB\)$/);
});

test('a grabbed season pack names the episodes as a range, under the key of the season first', async () => {
  const out = await read({
    eventType: 'Grab',
    series: LANTERN_KEEPER,
    episodes: episodes(2, 3, 1, 2),
    release: { releaseTitle: 'Lantern Keeper.S02.1080p.WEB.h264-GRP', size: 21474836480 },
  });
  assert.deepEqual(out, {
    kind: 'grab',
    app: 'Sonarr',
    who_key: 'couchcall:who:tv:371980:s2',
    text: 'Downloading Lantern Keeper (2022) S02E01-E03: Lantern Keeper.S02.1080p.WEB.h264-GRP (20.0 GB)',
  });
});

test('a show event is looked up under each season and each episode it is about', async () => {
  const keys = async (list) =>
    (
      await runNode(FILE, {
        nodes: {
          'Event from Radarr or Sonarr': [{ body: { eventType: 'Grab', series: LANTERN_KEEPER, episodes: list } }],
        },
      })
    ).map((item) => item.who_key);
  // A chat that asked for the season and one that asked for an episode of it
  // are both found.
  assert.deepEqual(await keys(episodes(2, 3, 4)), [
    'couchcall:who:tv:371980:s2',
    'couchcall:who:tv:371980:s2:e3',
    'couchcall:who:tv:371980:s2:e4',
  ]);
  // Season 1 is not looked up for an event about season 2, and the other way round.
  assert.deepEqual(await keys([...episodes(1, 9), ...episodes(2, 1)]), [
    'couchcall:who:tv:371980:s1',
    'couchcall:who:tv:371980:s2',
    'couchcall:who:tv:371980:s1:e9',
    'couchcall:who:tv:371980:s2:e1',
  ]);
  // Without episodes there is nothing to look up, and still one item to send.
  assert.deepEqual(await keys([]), [null]);
});

test('episodes are named by how many there are and whether they are in a row', async () => {
  const name = async (list) => (await read({ eventType: 'Download', series: LANTERN_KEEPER, episodes: list })).text;
  assert.equal(await name(episodes(2, 3)), 'Imported into the library: Lantern Keeper (2022) S02E03');
  assert.equal(await name(episodes(2, 1, 2, 3, 4)), 'Imported into the library: Lantern Keeper (2022) S02E01-E04');
  assert.equal(
    await name(episodes(2, 1, 3, 7)),
    'Imported into the library: Lantern Keeper (2022) season 2 (3 episodes)',
  );
  assert.equal(
    await name([...episodes(1, 9), ...episodes(2, 1)]),
    'Imported into the library: Lantern Keeper (2022) 2 episodes',
  );
  assert.equal(await name([]), 'Imported into the library: Lantern Keeper (2022)');
});

test('a year that is already in the title is not added again', async () => {
  const out = await read({
    eventType: 'Download',
    series: { title: 'Captain Orbit (2005)', year: 2005, tvdbId: 78804 },
    episodes: episodes(1, 1),
  });
  assert.equal(out.text, 'Imported into the library: Captain Orbit (2005) S01E01');
});

test('an import says when it replaces a copy of lower quality', async () => {
  const first = await read({ eventType: 'Download', movie: MERIDIAN, isUpgrade: false });
  assert.deepEqual(first, {
    kind: 'import',
    app: 'Radarr',
    who_key: 'couchcall:who:movie:603',
    text: 'Imported into the library: Glass Meridian (1999)',
  });
  const upgrade = await read({ eventType: 'Download', movie: MERIDIAN, isUpgrade: true });
  assert.equal(upgrade.text, 'Imported into the library in better quality: Glass Meridian (1999)');
});

test('a download that needs help is reported with the reasons, each once', async () => {
  const reason = 'No files found are eligible for import in /data/torrents/movies/Glass.Meridian.1999';
  const out = await read({
    eventType: 'ManualInteractionRequired',
    movie: MERIDIAN,
    downloadStatusMessages: [
      { title: 'a.mkv', messages: [reason] },
      { title: 'b.mkv', messages: [reason, ''] },
    ],
  });
  assert.deepEqual(out, {
    kind: 'failed',
    app: 'Radarr',
    who_key: 'couchcall:who:movie:603',
    text: `Download failed: Glass Meridian (1999). ${reason} Look at Activity > Queue in Radarr.`,
  });
  const bare = await read({ eventType: 'ManualInteractionRequired', series: LANTERN_KEEPER, episodes: episodes(2, 3) });
  assert.equal(bare.text, 'Download failed: Lantern Keeper (2022) S02E03. Look at Activity > Queue in Sonarr.');
});

test('every other event is ignored', async () => {
  assert.deepEqual(await read({ eventType: 'Health', level: 'warning', message: 'x' }), { kind: 'ignore' });
  assert.deepEqual(await read({ eventType: 'Rename', series: LANTERN_KEEPER }), { kind: 'ignore' });
  assert.deepEqual(await read({ eventType: 'MovieAdded', movie: MERIDIAN }), { kind: 'ignore' });
  assert.deepEqual(await read(undefined), { kind: 'ignore' });
});
