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
