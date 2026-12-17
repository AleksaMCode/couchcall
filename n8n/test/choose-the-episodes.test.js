'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'request/choose-the-episodes.js';

const PROFILES = [
  { id: 4, name: 'Couchcall-1080p' },
  { id: 5, name: 'Couchcall-2160p' },
];

// Season 2 of a show with ids 201..205; "files" and "monitored" list episode numbers.
const season = ({ files = [], monitored = [], count = 5 } = {}) =>
  Array.from({ length: count }, (_, index) => ({
    id: 201 + index,
    seasonNumber: 2,
    episodeNumber: index + 1,
    hasFile: files.includes(index + 1),
    monitored: monitored.includes(index + 1),
  }));

const KEPT = ' The show was added to Sonarr with nothing monitored.';

// How the request reached this node:
//   'existing' the lookup found the show in Sonarr
//   'added'    this request added the show
//   'reused'   this request's add was refused, and the show was found after all
const choose = async ({
  episode = null,
  episodes = season(),
  route = 'existing',
  show = {},
  label,
  body = null,
  runIndex = 0,
  prepared = {},
  request = {},
} = {}) => {
  const nodes = {
    'Check request': [{ request: { season: 2, episode, ...request } }],
    'Pick the show': [{ show: { tvdbId: 371980 }, name: 'Lantern Keeper (2022)' }],
    'Prepare the show': [
      { label: label ?? `Lantern Keeper (2022) ${episode ? `S02E0${episode}` : 'season 2'}`, body, ...prepared },
    ],
    'Show id': [{ series_id: 7 }],
    'Get the show': [{ id: 7, qualityProfileId: 4, ...show }],
    "Get Sonarr's quality profiles": PROFILES,
  };
  if (route !== 'existing') nodes['Add the show'] = [{}];
  if (route === 'reused') nodes['Find the show'] = [{ id: 7 }];
  const [out] = await runNode(FILE, { input: episodes, nodes, runIndex });
  return out;
};

test('waits while Sonarr has no episodes for the season yet', async () => {
  assert.deepEqual(await choose({ episodes: [{}] }), { state: 'wait' });
});

test('waits while Sonarr is still setting the show up, even with episodes listed', async () => {
  assert.deepEqual(await choose({ show: { addOptions: { monitor: 'none' } } }), { state: 'wait' });
});

test('gives up waiting on the last try, with the reason', async () => {
  const empty = await choose({ episodes: [{}], runIndex: 19 });
  assert.equal(empty.state, 'fail');
  assert.match(empty.reply, /has no episodes for Lantern Keeper \(2022\) season 2 yet/);
  const settingUp = await choose({ show: { addOptions: {} }, runIndex: 19 });
  assert.equal(settingUp.state, 'fail');
  assert.match(settingUp.reply, /still setting up Lantern Keeper \(2022\)/);
  assert.equal((await choose({ episodes: [{}], runIndex: 18 })).state, 'wait');
});

test('one episode: monitors the show and that episode', async () => {
  const out = await choose({ episode: 3 });
  assert.equal(out.state, 'ok');
  assert.equal(out.app, 'Sonarr');
  assert.equal(out.whole_season, false);
  assert.equal(out.lock_key, 'couchcall:req:tv:371980:s2:e3');
  assert.deepEqual(out.episode_ids, [203]);
  // No season in the season pass: only the show itself is switched on.
  assert.deepEqual(out.season_pass, { series: [{ id: 7, monitored: true }] });
});

test('one episode that already has a file is not requested again', async () => {
  const out = await choose({ episode: 3, episodes: season({ files: [3] }) });
  assert.deepEqual(out, { state: 'fail', reply: 'Lantern Keeper (2022) S02E03 is already in the library.' });
});

test('a season the set-up show does not have is refused instead of waited for', async () => {
  const show = { seasons: [{ seasonNumber: 0 }, { seasonNumber: 1 }] };
  const reply = 'Lantern Keeper (2022) has no season 2.';
  assert.deepEqual(await choose({ episodes: [{}], show }), { state: 'fail', reply });
  assert.deepEqual(await choose({ episodes: [{}], show, route: 'added' }), { state: 'fail', reply: `${reply}${KEPT}` });
  assert.deepEqual(await choose({ episodes: [{}], show, route: 'reused' }), { state: 'fail', reply });
});

test('a season the show lists keeps waiting for its episodes', async () => {
  const show = { seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] };
  assert.deepEqual(await choose({ episodes: [{}], show }), { state: 'wait' });
  // No season list at all says nothing about the season.
  assert.deepEqual(await choose({ episodes: [{}], show: { seasons: [] } }), { state: 'wait' });
});

test('the season list is not trusted while Sonarr is still setting the show up', async () => {
  const show = { addOptions: { monitor: 'none' }, seasons: [{ seasonNumber: 1 }] };
  assert.deepEqual(await choose({ episodes: [{}], show, route: 'added' }), { state: 'wait' });
});

test('an episode that does not exist: a show that was already there is left alone', async () => {
  const out = await choose({ episode: 9 });
  assert.deepEqual(out, { state: 'fail', reply: 'Lantern Keeper (2022) season 2 has no episode 9.' });
});

test('an episode that does not exist: a show this request added is kept, and the reply says so', async () => {
  const out = await choose({ episode: 9, route: 'added' });
  assert.deepEqual(out, { state: 'fail', reply: `Lantern Keeper (2022) season 2 has no episode 9.${KEPT}` });
});

test('an episode that does not exist: a show another request added is left alone', async () => {
  assert.deepEqual(await choose({ episode: 9, route: 'reused' }), {
    state: 'fail',
    reply: 'Lantern Keeper (2022) season 2 has no episode 9.',
  });
});

test('a season with nothing downloaded: every episode chosen, season monitored', async () => {
  const out = await choose();
  assert.equal(out.state, 'ok');
  assert.equal(out.whole_season, true);
  assert.equal(out.lock_key, 'couchcall:req:tv:371980:s2:eall');
  assert.deepEqual(out.episode_ids, [201, 202, 203, 204, 205]);
  assert.deepEqual(out.season_pass, {
    series: [{ id: 7, monitored: true, seasons: [{ seasonNumber: 2, monitored: true }] }],
  });
});

test('a partly downloaded season: only the missing episodes are chosen', async () => {
  const out = await choose({ episodes: season({ files: [1, 4] }) });
  assert.deepEqual(out.episode_ids, [202, 203, 205]);
  // The season itself is still monitored, for episodes added to it later.
  assert.deepEqual(out.season_pass.series[0].seasons, [{ seasonNumber: 2, monitored: true }]);
});

test('a fully downloaded season is not requested again', async () => {
  const out = await choose({ episodes: season({ files: [1, 2, 3, 4, 5] }) });
  assert.deepEqual(out, { state: 'fail', reply: 'Lantern Keeper (2022) season 2 is already in the library.' });
});

test('episodes of other seasons in the list are ignored', async () => {
  const other = { id: 101, seasonNumber: 1, episodeNumber: 1, hasFile: false, monitored: false };
  const out = await choose({ episodes: [other, ...season()] });
  assert.deepEqual(out.episode_ids, [201, 202, 203, 204, 205]);
});

test('a reused show with another profile: the reply names the profile it has', async () => {
  const out = await choose({
    route: 'reused',
    label: 'Lantern Keeper (2022) season 2, up to 4K',
    body: { qualityProfileId: 5 },
    show: { qualityProfileId: 4 },
  });
  assert.equal(out.name, 'Lantern Keeper (2022) season 2, with the show\'s existing profile "Couchcall-1080p"');
});

test('a reused show with the same profile keeps the reply as it was', async () => {
  const out = await choose({
    route: 'reused',
    label: 'Lantern Keeper (2022) season 2, up to 4K',
    body: { qualityProfileId: 5 },
    show: { qualityProfileId: 5 },
  });
  assert.equal(out.name, 'Lantern Keeper (2022) season 2, up to 4K');
});

test('no step of the workflow removes a show from Sonarr', () => {
  // A show added for a request that is then refused may already be in use by
  // another request, so it is never removed automatically.
  const workflow = require('../workflows/request.json');
  const deletes = workflow.nodes.filter((node) => node.parameters.method === 'DELETE').map((node) => node.name);
  assert.deepEqual(deletes, []);
  assert.deepEqual(
    workflow.connections['Episodes ready?'].main.map((output) => output.map((to) => to.node)),
    [['Lock the request'], ['Wait a moment'], ['Send reply']],
  );
});

// --- Subtitle tags ----------------------------------------------------------

test('only the tags this request changes are sent, as "remove" and "add"', async () => {
  const out = await choose({ show: { tags: [1, 4] }, prepared: { note: ', note', tags_add: [3], tags_remove: [4] } });
  assert.equal(out.state, 'ok');
  assert.equal(out.note, ', note');
  // Tag 1 belongs to someone else and is not in either list, so a change that
  // another request makes to the show meanwhile is kept.
  assert.deepEqual(out.tag_changes, {
    remove: { seriesIds: [7], tags: [4], applyTags: 'remove' },
    add: { seriesIds: [7], tags: [3], applyTags: 'add' },
  });
});

test('a tag the show already has, or does not have, is left out', async () => {
  const out = await choose({ show: { tags: [3] }, prepared: { tags_add: [3, 5], tags_remove: [4] } });
  assert.deepEqual(out.tag_changes.remove.tags, []);
  assert.deepEqual(out.tag_changes.add.tags, [5]);
});

test("nothing is sent when the show's tags stay as they are", async () => {
  // A show added a moment ago already has its tags.
  assert.equal((await choose({ show: { tags: [3] }, prepared: { tags_add: [3], tags_remove: [] } })).tag_changes, null);
  assert.equal((await choose({ show: { tags: [1] }, prepared: { tags_add: [], tags_remove: [4] } })).tag_changes, null);
  const plain = await choose();
  assert.equal(plain.tag_changes, null);
  assert.equal(plain.note, '');
});

test("a request that says nothing about subtitles reads the show's setting from the fresh tags", async () => {
  // Another request turned subtitles off after the lookup, when the note was still empty.
  const now = await choose({ show: { tags: [1, 3] }, prepared: { note: '', off_tag: 3 } });
  assert.equal(now.note, ', without subtitles, as set for the show before');
  // And the other way round: subtitles were turned on again meanwhile.
  const back = await choose({
    show: { tags: [1] },
    prepared: { note: ', without subtitles, as set for the show before', off_tag: 3 },
    request: { subtitles: null, translate: false },
  });
  assert.equal(back.note, ', without AI translation');
});

test('a stated subtitle choice keeps the note "Prepare the show" wrote', async () => {
  const note = ', with subtitles again for the whole show, without AI translation';
  const out = await choose({ show: { tags: [3] }, prepared: { note, off_tag: 3 }, request: { subtitles: true } });
  assert.equal(out.note, note);
});

test('too little free space refuses a request only when something is left to download', async () => {
  const no_space = 'Not enough free space for Lantern Keeper (2022) season 2.';
  for (const episode of [null, 3]) {
    assert.deepEqual(await choose({ episode, prepared: { no_space } }), { state: 'fail', reply: no_space });
    const here = await choose({ episode, episodes: season({ files: [1, 2, 3, 4, 5] }), prepared: { no_space } });
    assert.match(here.reply, /is already in the library/);
  }
});
