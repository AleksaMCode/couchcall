'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const PICK = 'request/pick-the-match.js';
const BUILD = 'request/build-the-add-request.js';

const SALTMARSHES = [
  { title: 'Saltmarsh', year: 2021, tmdbId: 438631 },
  { title: 'Saltmarsh', year: 1984, tmdbId: 841 },
  { title: 'Saltmarsh: Part Two', year: 2024, tmdbId: 693134 },
  { title: 'The Quiet Orchard', originalTitle: 'Tihi voćnjak', year: 1972, tmdbId: 238 },
];

const pick = async (title, year, films = SALTMARSHES) => {
  const [out] = await runNode(PICK, { input: films, nodes: { 'Check request': [{ request: { title, year } }] } });
  return out;
};

test('one film with the title is picked', async () => {
  const out = await pick('saltmarsh part two', null);
  assert.equal(out.ok, true);
  assert.equal(out.movie.tmdbId, 693134);
  assert.equal(out.name, 'Saltmarsh: Part Two (2024)');
});

test('the original title matches too', async () => {
  assert.equal((await pick('Tihi voćnjak', null)).movie.tmdbId, 238);
});

test('several films with the title: the year is asked for', async () => {
  const out = await pick('Saltmarsh', null);
  assert.deepEqual(out, {
    ok: false,
    reply: 'Several films match "Saltmarsh" (2021, 1984). Add the year, for example "Saltmarsh 2021".',
  });
});

test('the year decides between films with the same title', async () => {
  assert.equal((await pick('Saltmarsh', 1984)).movie.tmdbId, 841);
});

test('a year written in the title is used when no year was given separately', async () => {
  assert.equal((await pick('Saltmarsh (1984)', null)).movie.tmdbId, 841);
  assert.equal((await pick('Saltmarsh: Part Two (2024)', null)).movie.tmdbId, 693134);
  assert.match((await pick('Saltmarsh (1999)', null)).reply, /^No exact match for "Saltmarsh \(1999\)"/);
});

test('the year given separately wins over the one in the title', async () => {
  assert.equal((await pick('Saltmarsh (1984)', 2021)).movie.tmdbId, 438631);
});

test('a film whose own title ends with a year in brackets is matched as written', async () => {
  const films = [
    { title: 'Carnival (1999)', year: 2005, tmdbId: 1 },
    { title: 'Carnival', year: 1999, tmdbId: 2 },
  ];
  assert.equal((await pick('Carnival (1999)', null, films)).movie.tmdbId, 1);
});

test('a year given separately is checked before a film with the literal title blocks the fallback', async () => {
  const films = [
    { title: 'Carnival (1999)', year: 2005, tmdbId: 1 },
    { title: 'Carnival', year: 2021, tmdbId: 2 },
    { title: 'Carnival', year: 1999, tmdbId: 3 },
  ];
  // No film is called "Carnival (1999)" in 2021, so the title without its year is tried.
  assert.equal((await pick('Carnival (1999)', 2021, films)).movie.tmdbId, 2);
  // The literal title with its own year still comes first.
  assert.equal((await pick('Carnival (1999)', 2005, films)).movie.tmdbId, 1);
  // Without a separate year the literal title is preferred, as before.
  assert.equal((await pick('Carnival (1999)', null, films)).movie.tmdbId, 1);
  assert.match((await pick('Carnival (1999)', 1980, films)).reply, /^No exact match/);
});

test('the example in the reply does not repeat a year from the title', async () => {
  const films = [
    { title: 'Copper Sky', year: 1995, tmdbId: 949 },
    { title: 'Copper Sky', year: 1995, tmdbId: 950 },
    { title: 'Copper Sky', year: 1986, tmdbId: 951 },
  ];
  // Without a film of its own name, "Copper Sky (1986)" would simply be picked; two
  // films from 1986 make it ambiguous again.
  const reply = (
    await pick('Copper Sky (1995)', null, [
      ...films,
      { title: 'Copper Sky (1995)', year: 1972, tmdbId: 952 },
      { title: 'Copper Sky (1995)', year: 1987, tmdbId: 953 },
    ])
  ).reply;
  assert.equal(
    reply,
    'Several films match "Copper Sky (1995)" (1972, 1987). Add the year, for example "Copper Sky (1995) 1972".',
  );
});

test('a year is suggested only when it belongs to one film alone', async () => {
  const films = [
    { title: 'Copper Sky', year: 1995, tmdbId: 949 },
    { title: 'Copper Sky', year: 1995, tmdbId: 950 },
    { title: 'Copper Sky', year: 1986, tmdbId: 951 },
  ];
  assert.equal(
    (await pick('Copper Sky', null, films)).reply,
    'Several films match "Copper Sky" (1995, 1995, 1986). Add the year, for example "Copper Sky 1986".',
  );
});

test('films that share title and year: the reply does not suggest a retry that fails again', async () => {
  const films = [
    { title: 'Copper Sky', year: 1995, tmdbId: 949 },
    { title: 'Copper Sky', year: 1995, tmdbId: 950 },
  ];
  const expected = (asked) =>
    `Several films match "${asked}" (1995, 1995), and the year does not tell them apart. Add the one you want in Radarr.`;
  assert.equal((await pick('Copper Sky', null, films)).reply, expected('Copper Sky'));
  assert.equal((await pick('Copper Sky', 1995, films)).reply, expected('Copper Sky (1995)'));
  assert.equal((await pick('Copper Sky (1995)', null, films)).reply, expected('Copper Sky (1995)'));
});

test('no film with the title: the closest results are named', async () => {
  const out = await pick('Saltmarshs', null);
  assert.equal(
    out.reply,
    'No exact match for "Saltmarshs". Closest: Saltmarsh (2021), Saltmarsh (1984), Saltmarsh: Part Two (2024).',
  );
});

test('an empty lookup result means nothing was found', async () => {
  assert.deepEqual(await pick('Zzzqqqxx', 1999, [{}]), { ok: false, reply: 'Nothing found for "Zzzqqqxx (1999)".' });
});

test('a film Radarr already has is not added again', async () => {
  const have = (extra) => [{ title: 'Copper Sky', year: 1995, tmdbId: 949, id: 12, ...extra }];
  assert.equal(
    (await pick('Copper Sky', null, have({ hasFile: true }))).reply,
    'Copper Sky (1995) is already in the library.',
  );
  assert.equal(
    (await pick('Copper Sky', null, have({ hasFile: false, monitored: true }))).reply,
    'Copper Sky (1995) was already requested. Radarr is still looking for it.',
  );
  assert.match(
    (await pick('Copper Sky', null, have({ hasFile: false, monitored: false }))).reply,
    /in Radarr but not monitored/,
  );
});

const GB = 1024 ** 3;

const build = async (resolution, profiles, { request = {}, tag, limit = 30, folders } = {}) => {
  const [out] = await runNode(BUILD, {
    input: profiles,
    nodes: {
      Settings: [
        {
          profile_default: 'Couchcall-1080p',
          profile_4k: 'Couchcall-2160p',
          movies_root: '/data/Media/Films',
          min_free_gb_film: limit,
        },
      ],
      'Check request': [{ request: { resolution, ...request } }],
      'Pick the match': [{ movie: { title: 'Copper Sky', year: 1995, tmdbId: 949 }, name: 'Copper Sky (1995)' }],
      "Get Radarr's root folders": folders ?? [{ path: '/data/Media/Films', freeSpace: 500 * GB }],
      ...(tag === undefined ? {} : { "Get Radarr's no-subtitles tag": [tag] }),
    },
  });
  return out;
};
const PROFILES = [
  { id: 4, name: 'Couchcall-1080p' },
  { id: 5, name: 'Couchcall-2160p' },
];

test('the add request uses the default profile and the films folder', async () => {
  const out = await build('1080p', PROFILES);
  assert.equal(out.ok, true);
  assert.equal(out.app, 'Radarr');
  assert.equal(out.name, 'Copper Sky (1995)');
  assert.equal(out.lock_key, 'couchcall:req:movie:949');
  assert.deepEqual(out.body, {
    title: 'Copper Sky',
    year: 1995,
    tmdbId: 949,
    rootFolderPath: '/data/Media/Films',
    qualityProfileId: 4,
    monitored: true,
    minimumAvailability: 'released',
    tags: [],
    addOptions: { searchForMovie: true },
  });
  assert.equal(out.note, '');
});

const TAG = { id: 3, label: 'no-subs' };

test('a film without subtitles is added with the tag that turns them off', async () => {
  const out = await build('1080p', PROFILES, { request: { subtitles: false, translate: false }, tag: TAG });
  assert.equal(out.ok, true);
  assert.deepEqual(out.body.tags, [3]);
  assert.equal(out.note, ', without subtitles');
});

test('subtitles that were asked for or not mentioned add no tag', async () => {
  for (const subtitles of [true, null]) {
    const out = await build('1080p', PROFILES, { request: { subtitles }, tag: TAG });
    assert.deepEqual(out.body.tags, []);
    assert.equal(out.note, '');
  }
});

test('a translation that was asked for or declined is named in the reply', async () => {
  const out = await build('1080p', PROFILES, { request: { subtitles: null, translate: false } });
  assert.deepEqual(out.body.tags, []);
  assert.equal(out.note, ', without AI translation');
  const asked = await build('1080p', PROFILES, { request: { subtitles: null, translate: true } });
  assert.equal(asked.note, ', with AI translation');
});

test('without subtitles, an answer from Radarr without a tag id stops the request', async () => {
  for (const tag of [{}, { id: '3' }, { message: 'error' }]) {
    const out = await build('1080p', PROFILES, { request: { subtitles: false }, tag });
    assert.equal(out.ok, false);
    assert.match(out.reply, /Radarr did not return the tag that turns subtitles off/);
  }
});

test('a 4K request uses the 4K profile and says so', async () => {
  const out = await build('2160p', PROFILES);
  assert.equal(out.body.qualityProfileId, 5);
  assert.equal(out.name, 'Copper Sky (1995), up to 4K');
});

test('a profile that Radarr does not have is reported by name', async () => {
  const out = await build('2160p', [PROFILES[0]]);
  assert.equal(out.ok, false);
  assert.match(out.reply, /Radarr has no quality profile named "Couchcall-2160p"/);
});

test('a film is refused when the drive has less free space than the limit', async () => {
  const folders = [
    { path: '/other', freeSpace: 900 * GB },
    { path: '/data/Media/Films/', freeSpace: 29.99 * GB },
  ];
  assert.deepEqual(await build('1080p', PROFILES, { folders }), {
    ok: false,
    reply: 'Not enough free space for Copper Sky (1995): 29.9 GB free, and a film needs at least 30 GB.',
  });
});

test('a film is accepted when the free space is exactly the limit', async () => {
  const folders = [{ path: '/data/Media/Films', freeSpace: 30 * GB }];
  assert.equal((await build('1080p', PROFILES, { folders })).ok, true);
});

test('a full drive is refused as well', async () => {
  const folders = [{ path: '/data/Media/Films', freeSpace: 0 }];
  assert.match((await build('1080p', PROFILES, { folders })).reply, /: 0\.0 GB free/);
});

test('a limit of 0 turns the check of the free space off', async () => {
  for (const folders of [[{}], [{ path: '/data/Media/Films', freeSpace: 0 }]]) {
    assert.equal((await build('1080p', PROFILES, { limit: 0, folders })).ok, true);
  }
});

test('a film is not added when the free space is not known', async () => {
  assert.match(
    (await build('1080p', PROFILES, { folders: [{}] })).reply,
    /^Radarr has no root folder "\/data\/Media\/Films"/,
  );
  const folders = [{ path: '/data/Media/Films', accessible: false, freeSpace: null }];
  assert.match((await build('1080p', PROFILES, { folders })).reply, /^Radarr could not tell how much space is free/);
});
