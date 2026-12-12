'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode, fixture } = require('./helpers');

const FILE = 'request/pick-the-show.js';

// The fixtures have the shape of real answers of Sonarr's series lookup,
// cut down to the fields this node reads. They were taken from real lookups,
// with every title replaced by a made-up one: titles that were the same are
// still the same, and endings such as "(US)" or "(2005)" are kept, so each
// fixture still holds the near-matches the real lookup returned.
const pick = async (title, year, lookup, season = 1) => {
  const [out] = await runNode(FILE, {
    input: fixture(`sonarr-lookup/${lookup}.json`),
    nodes: { 'Check request': [{ request: { title, year, season } }] },
  });
  return out;
};

const SEVERAL = /^Several shows match/;
const NONE = /^No exact match/;

// [requested title, year, lookup fixture, expected show title or reply]
const cases = [
  // A request that names an edition matches only that edition.
  ['The Night Ledger (US)', null, 'night-ledger-us-in-brackets', 'The Night Ledger (US)'],
  ['The Night Ledger (US)', null, 'night-ledger', 'The Night Ledger (US)'],
  ['The Night Ledger (US)', 2005, 'night-ledger-us-in-brackets', 'The Night Ledger (US)'],
  ['The Night Ledger (US)', 2001, 'night-ledger', NONE],
  ['Marrow Street (US)', null, 'marrow-street-us-in-brackets', 'Marrow Street (US)'],
  ['Tin Harbor (US)', null, 'tin-harbor', 'Tin Harbor (US)'],
  // Two shows share the edition; the year decides.
  ['The Night Ledger (CA)', null, 'night-ledger', SEVERAL],
  ['The Night Ledger (CA)', 2006, 'night-ledger', 'The Night Ledger (CA)'],
  // A country without brackets is an edition only when no show has that title.
  ['The Night Ledger US', null, 'night-ledger-us', 'The Night Ledger (US)'],
  ['Marrow Street US', null, 'marrow-street', 'Marrow Street (US)'],
  ['Wait For US', null, 'wait-for-us', SEVERAL],
  // Without an edition every show with the title matches.
  ['The Night Ledger', null, 'night-ledger', SEVERAL],
  ['The Night Ledger', 2001, 'night-ledger', 'The Night Ledger'],
  ['The Night Ledger', 2005, 'night-ledger', 'The Night Ledger (US)'],
  ['Marrow Street', null, 'marrow-street', SEVERAL],
  ['Tin Harbor', 1990, 'tin-harbor', 'Tin Harbor'],
  ['Wait For Us', null, 'wait-for-us', SEVERAL],
  ['Wait For Us', 2016, 'wait-for-us', 'Wait For Us'],
  // A year in the title is compared with the show's year.
  ['Captain Orbit', null, 'captain-orbit', SEVERAL],
  ['Captain Orbit', 2005, 'captain-orbit', 'Captain Orbit (2005)'],
  ['Captain Orbit (2005)', 2005, 'captain-orbit', 'Captain Orbit (2005)'],
  // A year written in the title is used when no year was given separately.
  ['Captain Orbit (2005)', null, 'captain-orbit', 'Captain Orbit (2005)'],
  ['Captain Orbit (1963)', null, 'captain-orbit', 'Captain Orbit'],
  ['Marrow Street (2011)', null, 'marrow-street', 'Marrow Street (US)'],
  ['The Night Ledger (CA) (2006)', null, 'night-ledger', 'The Night Ledger (CA)'],
  ['Captain Orbit (1999)', null, 'captain-orbit', NONE],
  // The year given separately wins over the one in the title.
  ['Captain Orbit (2005)', 2009, 'captain-orbit', 'Captain Orbit (2009)'],
  // A show is also found by the year in its own title, which can differ from
  // its year: "Captain Orbit (2023)" has 2024.
  ['Captain Orbit (2023)', null, 'captain-orbit', 'Captain Orbit (2023)'],
  ['Captain Orbit', 2023, 'captain-orbit', 'Captain Orbit (2023)'],
  ['Captain Orbit', 2024, 'captain-orbit', 'Captain Orbit (2023)'],
  ['Lantern Keeper', null, 'lantern-keeper', 'Lantern Keeper'],
];

for (const [title, year, lookup, expected] of cases) {
  test(`"${title}"${year ? ` ${year}` : ''} in the lookup for ${lookup}`, async () => {
    const out = await pick(title, year, lookup);
    if (typeof expected === 'string') {
      assert.equal(out.ok, true, out.reply);
      assert.equal(out.show.title, expected);
    } else {
      assert.equal(out.ok, false, out.name);
      assert.match(out.reply, expected);
    }
  });
}

test('the name carries the year unless the title already ends with it', async () => {
  assert.equal((await pick('Lantern Keeper', null, 'lantern-keeper', 2)).name, 'Lantern Keeper (2022)');
  assert.equal((await pick('Captain Orbit', 2005, 'captain-orbit')).name, 'Captain Orbit (2005)');
});

test('a season the show does not have is refused', async () => {
  const out = await pick('Lantern Keeper', null, 'lantern-keeper', 9);
  assert.deepEqual(out, { ok: false, reply: 'Lantern Keeper (2022) has no season 9.' });
});

test('an empty lookup result means nothing was found', async () => {
  const [out] = await runNode(FILE, {
    input: [{}],
    nodes: { 'Check request': [{ request: { title: 'Zzzqqqxx', year: null, season: 1 } }] },
  });
  assert.deepEqual(out, { ok: false, reply: 'Nothing found for "Zzzqqqxx".' });
});

test('the example for several matches keeps the season or episode that was asked for', async () => {
  const ask = async (request) => {
    const [out] = await runNode(FILE, {
      input: fixture('sonarr-lookup/night-ledger.json'),
      nodes: { 'Check request': [{ request }] },
    });
    return out.reply;
  };
  const episode = await ask({ title: 'The Night Ledger', year: null, season: 1, episode: 1 });
  assert.match(episode, /^Several shows match "The Night Ledger" \(/);
  assert.match(episode, /Add the year, for example "The Night Ledger \d{4} S01E01"\.$/);
  const season = await ask({ title: 'The Night Ledger', year: null, season: 12, episode: null });
  assert.match(season, /Add the year, for example "The Night Ledger \d{4} season 12"\.$/);
});

const several = async (request, shows) => {
  const [out] = await runNode(FILE, {
    input: shows.map((show, index) => ({ tvdbId: index + 1, seasons: [], ...show })),
    nodes: { 'Check request': [{ request: { year: null, season: 1, episode: null, ...request } }] },
  });
  return out.reply;
};

test('several shows: the suggested year is one that belongs to a single show', async () => {
  const shows = [
    { title: 'Carnival', year: 1995 },
    { title: 'Carnival', year: 1995 },
    { title: 'Carnival', year: 1986 },
  ];
  assert.equal(
    await several({ title: 'Carnival' }, shows),
    'Several shows match "Carnival" (1995, 1995, 1986). Add the year, for example "Carnival 1986 season 1".',
  );
});

test('several shows that share the year: the country is suggested instead', async () => {
  const shows = [
    { title: 'Carnival (US)', year: 1995 },
    { title: 'Carnival (CA)', year: 1995 },
  ];
  assert.equal(
    await several({ title: 'Carnival', episode: 4 }, shows),
    'Several shows match "Carnival" (1995, 1995). Say which one, for example "Carnival (US) S01E04".',
  );
  // The year is already part of the request, so only the country can be added.
  assert.equal(
    await several({ title: 'Carnival', year: 1995 }, shows),
    'Several shows match "Carnival (1995)" (1995, 1995). Say which one, for example "Carnival (US) 1995 season 1".',
  );
});

test('several shows: country and year together when neither is enough alone', async () => {
  const shows = [
    { title: 'Carnival (US)', year: 1995 },
    { title: 'Carnival (US)', year: 2001 },
    { title: 'Carnival', year: 1995 },
    { title: 'Carnival', year: 2001 },
  ];
  assert.equal(
    await several({ title: 'Carnival' }, shows),
    'Several shows match "Carnival" (1995, 2001, 1995, 2001). Say which one, for example "Carnival (US) 1995 season 1".',
  );
});

test('several shows that nothing tells apart: no retry is suggested', async () => {
  const shows = [
    { title: 'Carnival', year: 1995 },
    { title: 'Carnival', year: 1995 },
  ];
  const expected = (asked) =>
    `Several shows match "${asked}" (1995, 1995), and neither the year nor the country tells them apart. Add the one you want in Sonarr.`;
  assert.equal(await several({ title: 'Carnival' }, shows), expected('Carnival'));
  assert.equal(await several({ title: 'Carnival', year: 1995 }, shows), expected('Carnival (1995)'));
});

test('several shows in a lookup: every suggested example selects one show', async () => {
  for (const [title, lookup] of [
    ['The Night Ledger', 'night-ledger'],
    ['The Night Ledger (CA)', 'night-ledger'],
    ['Marrow Street', 'marrow-street'],
    ['Captain Orbit', 'captain-orbit'],
    ['Wait For Us', 'wait-for-us'],
  ]) {
    const reply = (await pick(title, null, lookup)).reply;
    const example = /for example "(.*) season 1"\.$/.exec(reply);
    assert.ok(example, reply);
    // The example is the title as asked, then a country in brackets or a year.
    const year = /^(.*) (\d{4})$/.exec(example[1]);
    const again = await pick(year ? year[1] : example[1], year ? Number(year[2]) : null, lookup);
    assert.equal(again.ok, true, `${reply} -> ${again.reply}`);
  }
});

test('a year given with the request picks the show of that year before one with the year in its title', async () => {
  const shows = [
    { title: 'Example', year: 2023 },
    { title: 'Example (2023)', year: 2024 },
  ];
  const picked = async (request) => {
    const [out] = await runNode(FILE, {
      input: shows.map((show, index) => ({ tvdbId: index + 1, seasons: [], ...show })),
      nodes: { 'Check request': [{ request: { year: null, season: 1, episode: null, ...request } }] },
    });
    return out.ok ? out.show.title : out.reply;
  };
  assert.equal(await picked({ title: 'Example', year: 2023 }), 'Example');
  assert.equal(await picked({ title: 'Example', year: 2024 }), 'Example (2023)');
  // Written in the title, the year is looked for in the titles first.
  assert.equal(await picked({ title: 'Example (2023)' }), 'Example (2023)');
  // Without any year both match, and each suggested year selects one show.
  assert.equal(
    await picked({ title: 'Example' }),
    'Several shows match "Example" (2023, 2024). Add the year, for example "Example 2023 season 1".',
  );
});

test('several shows: the example keeps a year that was given with the request', async () => {
  const shows = [
    { title: 'Carnival (US)', year: 1995 },
    { title: 'Carnival (US)', year: 2001 },
    { title: 'Carnival (CA)', year: 1995 },
  ];
  assert.equal(
    await several({ title: 'Carnival', year: 1995 }, shows),
    'Several shows match "Carnival (1995)" (1995, 1995). Say which one, for example "Carnival (US) 1995 season 1".',
  );
  // Sent back as it is, the example selects one show.
  const [again] = await runNode(FILE, {
    input: shows.map((show, index) => ({ tvdbId: index + 1, seasons: [], ...show })),
    nodes: { 'Check request': [{ request: { title: 'Carnival (US)', year: 1995, season: 1, episode: null } }] },
  });
  assert.equal(again.ok, true);
  assert.equal(again.show.year, 1995);
  // A year written in the title is already part of the example and is not repeated.
  assert.equal(
    await several({ title: 'Carnival (1995)' }, shows),
    'Several shows match "Carnival (1995)" (1995, 1995). Say which one, for example "Carnival (1995) (US) season 1".',
  );
});
