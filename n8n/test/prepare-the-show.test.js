'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'request/prepare-the-show.js';

const PROFILES = [
  { id: 4, name: 'Couchcall-1080p' },
  { id: 5, name: 'Couchcall-2160p' },
];

// The ids Sonarr returned for the two subtitle tags. 1 is another tag.
const OFF = { id: 3, label: 'no-subs' };
const ON = { id: 4, label: 'subs' };

const GB = 1024 ** 3;

const prepare = async ({
  show = {},
  season = 2,
  episode = null,
  resolution = '1080p',
  profiles = PROFILES,
  subtitles = null,
  translate = null,
  off = OFF,
  on = ON,
  limit = 60,
  folders = [{ path: '/data/Media/TV Shows/Shows', freeSpace: 500 * GB }],
} = {}) => {
  const [out] = await runNode(FILE, {
    input: profiles,
    nodes: {
      Settings: [
        {
          profile_default: 'Couchcall-1080p',
          profile_4k: 'Couchcall-2160p',
          tv_root: '/data/Media/TV Shows/Shows',
          min_free_gb_show: limit,
        },
      ],
      "Get Sonarr's root folders": folders,
      "Get Sonarr's no-subtitles tag": [off],
      "Get Sonarr's subtitles tag": [on],
      'Check request': [{ request: { season, episode, resolution, subtitles, translate } }],
      'Pick the show': [
        {
          show: {
            title: 'Lantern Keeper',
            tvdbId: 371980,
            // Sonarr's lookup gives the path only for a show it has.
            ...(show.id ? { path: '/data/Media/TV Shows/Shows/Lantern Keeper' } : {}),
            ...show,
          },
          name: 'Lantern Keeper (2022)',
        },
      ],
    },
  });
  return out;
};

test('a new show is added with nothing monitored and no search', async () => {
  const out = await prepare();
  assert.equal(out.ok, true);
  assert.equal(out.series_id, 0);
  assert.equal(out.label, 'Lantern Keeper (2022) season 2');
  assert.deepEqual(out.body, {
    title: 'Lantern Keeper',
    tvdbId: 371980,
    tags: [],
    rootFolderPath: '/data/Media/TV Shows/Shows',
    qualityProfileId: 4,
    monitored: true,
    seasonFolder: true,
    monitorNewItems: 'none',
    addOptions: { monitor: 'none', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false },
  });
});

test('an episode is named as S02E03', async () => {
  assert.equal((await prepare({ episode: 3 })).label, 'Lantern Keeper (2022) S02E03');
  assert.equal((await prepare({ season: 12, episode: 10 })).label, 'Lantern Keeper (2022) S12E10');
});

test('a 4K request for a new show uses the 4K profile and says so', async () => {
  const out = await prepare({ resolution: '2160p' });
  assert.equal(out.body.qualityProfileId, 5);
  assert.equal(out.label, 'Lantern Keeper (2022) season 2, up to 4K');
});

test('a profile that Sonarr does not have is reported by name', async () => {
  const out = await prepare({ resolution: '2160p', profiles: [PROFILES[0]] });
  assert.equal(out.ok, false);
  assert.match(out.reply, /Sonarr has no quality profile named "Couchcall-2160p"/);
});

test('a show already in Sonarr is not added again', async () => {
  const out = await prepare({ show: { id: 7, qualityProfileId: 4 } });
  assert.deepEqual(out, {
    ok: true,
    series_id: 7,
    label: 'Lantern Keeper (2022) season 2',
    note: '',
    off_tag: 3,
    tags_add: [],
    tags_remove: [],
    no_space: '',
    body: null,
  });
});

test('a new show without subtitles is added with the tag that turns them off', async () => {
  const out = await prepare({ subtitles: false });
  assert.deepEqual(out.body.tags, [3]);
  assert.deepEqual(out.tags_add, [3]);
  assert.equal(out.note, ', without subtitles for the whole show');
});

test('a show in Sonarr without subtitles gets the tag, and loses the tag for subtitles', async () => {
  const out = await prepare({ show: { id: 7, tags: [1, 4] }, subtitles: false });
  assert.deepEqual(out.tags_add, [3]);
  assert.deepEqual(out.tags_remove, [4]);
  assert.equal(out.body, null);
});

test('subtitles asked for again: the tag comes off, and the tag for subtitles goes on', async () => {
  const out = await prepare({ show: { id: 7, tags: [1, 3] }, subtitles: true });
  assert.deepEqual(out.tags_remove, [3]);
  assert.deepEqual(out.tags_add, [4]);
  assert.equal(out.note, ', with subtitles again for the whole show');
});

test('a request that says nothing leaves the show as it is, and says when its subtitles are off', async () => {
  const off = await prepare({ show: { id: 7, tags: [3] } });
  assert.deepEqual([off.tags_add, off.tags_remove], [[], []]);
  assert.equal(off.note, ', without subtitles, as set for the show before');
});

test('a stated choice always names both tags, even when the show seemed to have it', async () => {
  // Another request may change the show's tags before they are read again;
  // "Choose the episodes" sends only what differs from that fresh read.
  const on = await prepare({ show: { id: 7, tags: [1] }, subtitles: true });
  assert.deepEqual([on.tags_add, on.tags_remove], [[4], [3]]);
  // The reply speaks of subtitles "again" only when they were off.
  assert.equal(on.note, '');
  const off = await prepare({ show: { id: 7, tags: [1, 3] }, subtitles: false });
  assert.deepEqual([off.tags_add, off.tags_remove], [[3], [4]]);
  // A new show asked for with subtitles gets the tag for them when it is added.
  assert.deepEqual((await prepare({ subtitles: true })).body.tags, [4]);
});

test('a declined translation is named in the reply', async () => {
  assert.equal((await prepare({ translate: false })).note, ', without AI translation');
  assert.equal((await prepare({ show: { id: 7, tags: [1] }, translate: false })).note, ', without AI translation');
});

test('a declined translation is named after the subtitles, not replaced by them', async () => {
  const again = await prepare({ show: { id: 7, tags: [3] }, subtitles: true, translate: false });
  assert.equal(again.note, ', with subtitles again for the whole show, without AI translation');
  const asked = await prepare({ show: { id: 7, tags: [1] }, subtitles: true, translate: false });
  assert.equal(asked.note, ', without AI translation');
});

test('a show without subtitles says only that: there is nothing to translate', async () => {
  // "Check request" turns translate off with subtitles; the reply need not say it twice.
  const off = await prepare({ show: { id: 7, tags: [1] }, subtitles: false, translate: false });
  assert.equal(off.note, ', without subtitles for the whole show');
  const before = await prepare({ show: { id: 7, tags: [3] }, subtitles: null, translate: false });
  assert.equal(before.note, ', without subtitles, as set for the show before');
});

test('an answer from Sonarr without a tag id stops the request', async () => {
  for (const tags of [{ off: {} }, { on: { id: 'x' } }]) {
    const out = await prepare({ subtitles: null, ...tags });
    assert.equal(out.ok, false);
    assert.match(out.reply, /Sonarr did not return the tags for subtitles/);
  }
});

const LOW = [{ path: '/data/Media/TV Shows/Shows', freeSpace: 42.5 * GB }];

test('a new show is refused before it is added when the drive has too little free space', async () => {
  assert.deepEqual(await prepare({ folders: LOW }), {
    ok: false,
    reply: 'Not enough free space for Lantern Keeper (2022) season 2: 42.5 GB free, and a show needs at least 60 GB.',
  });
});

test('for a show already in Sonarr the refusal is passed on', async () => {
  const out = await prepare({ show: { id: 7, qualityProfileId: 4 }, episode: 3, folders: LOW });
  assert.equal(out.ok, true);
  assert.equal(
    out.no_space,
    'Not enough free space for Lantern Keeper (2022) S02E03: 42.5 GB free, and a show needs at least 60 GB.',
  );
});

test('a limit of 0 turns the check of the free space off', async () => {
  for (const folders of [[{}], LOW]) assert.equal((await prepare({ limit: 0, folders })).ok, true);
});

test('a show is not added when the free space is not known', async () => {
  assert.match((await prepare({ folders: [{}] })).reply, /^Sonarr has no root folder/);
  const folders = [{ path: '/data/Media/TV Shows/Shows', freeSpace: null }];
  assert.match((await prepare({ folders })).reply, /^Sonarr could not tell how much space is free/);
});

// The folder from the settings, and a second one on another drive.
const twoDrives = (inSettings, other) => [
  { path: '/data/Media/TV Shows/Shows', freeSpace: inSettings * GB },
  { path: '/tv2/', freeSpace: other * GB },
];
const ELSEWHERE = { id: 7, qualityProfileId: 4, path: '/tv2/Lantern Keeper' };

test('a show already in Sonarr is checked on the drive that holds it', async () => {
  const roomy = await prepare({ show: ELSEWHERE, folders: twoDrives(5, 500) });
  assert.equal(roomy.no_space, '');
  const full = await prepare({ show: ELSEWHERE, folders: twoDrives(500, 5) });
  assert.match(full.no_space, /: 5\.0 GB free/);
});

test('a new show is checked on the drive of the folder from the settings', async () => {
  assert.equal((await prepare({ folders: twoDrives(500, 5) })).ok, true);
  assert.match((await prepare({ folders: twoDrives(5, 500) })).reply, /: 5\.0 GB free/);
});

test('the closest root folder counts, and only whole folder names match', async () => {
  const folders = [
    { path: '/', freeSpace: 500 * GB },
    { path: '/tv', freeSpace: 400 * GB },
    { path: '/tv2', freeSpace: 5 * GB },
  ];
  assert.match((await prepare({ show: ELSEWHERE, folders })).no_space, /: 5\.0 GB free/);
  const unrelated = await prepare({ show: ELSEWHERE, folders: [folders[1]] });
  assert.equal(
    unrelated.no_space,
    'Sonarr has no root folder for Lantern Keeper (2022), which is in "/tv2/Lantern Keeper". Add the folder that holds it in Sonarr.',
  );
});

test('an unknown free space names the root folder the show uses', async () => {
  const folders = [twoDrives(500, 0)[0], { path: '/tv2', freeSpace: null }];
  assert.match(
    (await prepare({ show: ELSEWHERE, folders })).no_space,
    /^Sonarr could not tell how much space is free in "\/tv2"/,
  );
});
