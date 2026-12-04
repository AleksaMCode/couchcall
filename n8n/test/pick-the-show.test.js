'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode, fixture } = require('./helpers');

const FILE = 'request/pick-the-show.js';

// The fixtures are real answers of Sonarr's series lookup for the term in
// their name, cut down to the fields this node reads.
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
  ['The Office (US)', null, 'the-office-us-in-brackets', 'The Office (US)'],
  ['The Office (US)', null, 'the-office', 'The Office (US)'],
  ['The Office (US)', 2005, 'the-office-us-in-brackets', 'The Office (US)'],
  ['The Office (US)', 2001, 'the-office', NONE],
  ['Shameless (US)', null, 'shameless-us-in-brackets', 'Shameless (US)'],
  ['House of Cards (US)', null, 'house-of-cards', 'House of Cards (US)'],
  // Two shows share the edition; the year decides.
  ['The Office (CA)', null, 'the-office', SEVERAL],
  ['The Office (CA)', 2006, 'the-office', 'The Office (CA)'],
  // A country without brackets is an edition only when no show has that title.
  ['The Office US', null, 'the-office-us', 'The Office (US)'],
  ['Shameless US', null, 'shameless', 'Shameless (US)'],
  ['This Is US', null, 'this-is-us', SEVERAL],
  // Without an edition every show with the title matches.
  ['The Office', null, 'the-office', SEVERAL],
  ['The Office', 2001, 'the-office', 'The Office'],
  ['The Office', 2005, 'the-office', 'The Office (US)'],
  ['Shameless', null, 'shameless', SEVERAL],
  ['House of Cards', 1990, 'house-of-cards', 'House of Cards'],
  ['This Is Us', null, 'this-is-us', SEVERAL],
  ['This Is Us', 2016, 'this-is-us', 'This Is Us'],
  // A year in the title is compared with the show's year.
  ['Doctor Who', null, 'doctor-who', SEVERAL],
  ['Doctor Who', 2005, 'doctor-who', 'Doctor Who (2005)'],
  ['Doctor Who (2005)', 2005, 'doctor-who', 'Doctor Who (2005)'],
  // A year written in the title is used when no year was given separately.
  ['Doctor Who (2005)', null, 'doctor-who', 'Doctor Who (2005)'],
  ['Doctor Who (1963)', null, 'doctor-who', 'Doctor Who'],
  ['Shameless (2011)', null, 'shameless', 'Shameless (US)'],
  ['The Office (CA) (2006)', null, 'the-office', 'The Office (CA)'],
  ['Doctor Who (1999)', null, 'doctor-who', NONE],
  // The year given separately wins over the one in the title.
  ['Doctor Who (2005)', 2009, 'doctor-who', 'Doctor Who (2009)'],
  // A show is also found by the year in its own title, which can differ from
  // its year: "Doctor Who (2023)" has 2024.
  ['Doctor Who (2023)', null, 'doctor-who', 'Doctor Who (2023)'],
  ['Doctor Who', 2023, 'doctor-who', 'Doctor Who (2023)'],
  ['Doctor Who', 2024, 'doctor-who', 'Doctor Who (2023)'],
  ['Severance', null, 'severance', 'Severance'],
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
  assert.equal((await pick('Severance', null, 'severance', 2)).name, 'Severance (2022)');
  assert.equal((await pick('Doctor Who', 2005, 'doctor-who')).name, 'Doctor Who (2005)');
});

test('a season the show does not have is refused', async () => {
  const out = await pick('Severance', null, 'severance', 9);
  assert.deepEqual(out, { ok: false, reply: 'Severance (2022) has no season 9.' });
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
      input: fixture('sonarr-lookup/the-office.json'),
      nodes: { 'Check request': [{ request }] },
    });
    return out.reply;
  };
  const episode = await ask({ title: 'The Office', year: null, season: 1, episode: 1 });
  assert.match(episode, /^Several shows match "The Office" \(/);
  assert.match(episode, /Add the year, for example "The Office \d{4} S01E01"\.$/);
  const season = await ask({ title: 'The Office', year: null, season: 12, episode: null });
  assert.match(season, /Add the year, for example "The Office \d{4} season 12"\.$/);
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

test('several shows in a real lookup: every suggested example selects one show', async () => {
  for (const [title, lookup] of [
    ['The Office', 'the-office'],
    ['The Office (CA)', 'the-office'],
    ['Shameless', 'shameless'],
    ['Doctor Who', 'doctor-who'],
    ['This Is Us', 'this-is-us'],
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
