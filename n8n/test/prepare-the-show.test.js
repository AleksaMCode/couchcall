'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'request/prepare-the-show.js';

const PROFILES = [
  { id: 4, name: 'Couchcall-1080p' },
  { id: 5, name: 'Couchcall-2160p' },
];

const prepare = async ({ show = {}, season = 2, episode = null, resolution = '1080p', profiles = PROFILES } = {}) => {
  const [out] = await runNode(FILE, {
    input: profiles,
    nodes: {
      Settings: [
        { profile_default: 'Couchcall-1080p', profile_4k: 'Couchcall-2160p', tv_root: '/data/Media/TV Shows/Shows' },
      ],
      'Check request': [{ request: { season, episode, resolution } }],
      'Pick the show': [{ show: { title: 'Severance', tvdbId: 371980, ...show }, name: 'Severance (2022)' }],
    },
  });
  return out;
};

test('a new show is added with nothing monitored and no search', async () => {
  const out = await prepare();
  assert.equal(out.ok, true);
  assert.equal(out.series_id, 0);
  assert.equal(out.label, 'Severance (2022) season 2');
  assert.deepEqual(out.body, {
    title: 'Severance',
    tvdbId: 371980,
    rootFolderPath: '/data/Media/TV Shows/Shows',
    qualityProfileId: 4,
    monitored: true,
    seasonFolder: true,
    monitorNewItems: 'none',
    addOptions: { monitor: 'none', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false },
  });
});

test('an episode is named as S02E03', async () => {
  assert.equal((await prepare({ episode: 3 })).label, 'Severance (2022) S02E03');
  assert.equal((await prepare({ season: 12, episode: 10 })).label, 'Severance (2022) S12E10');
});

test('a 4K request for a new show uses the 4K profile and says so', async () => {
  const out = await prepare({ resolution: '2160p' });
  assert.equal(out.body.qualityProfileId, 5);
  assert.equal(out.label, 'Severance (2022) season 2, up to 4K');
});

test('a profile that Sonarr does not have is reported by name', async () => {
  const out = await prepare({ resolution: '2160p', profiles: [PROFILES[0]] });
  assert.equal(out.ok, false);
  assert.match(out.reply, /Sonarr has no quality profile named "Couchcall-2160p"/);
});

test('a show already in Sonarr is not added again', async () => {
  const out = await prepare({ show: { id: 7, qualityProfileId: 4 } });
  assert.deepEqual(out, { ok: true, series_id: 7, label: 'Severance (2022) season 2', body: null });
});

test('a show already in Sonarr keeps its profile, and the reply says so', async () => {
  const out = await prepare({ show: { id: 7, qualityProfileId: 4 }, resolution: '2160p' });
  assert.equal(out.label, 'Severance (2022) season 2, with the show\'s existing profile "Couchcall-1080p"');
});
