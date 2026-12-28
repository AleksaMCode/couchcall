'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const workflow = require('../workflows/subtitle-commands.json');

const SETTINGS = {
  command: 'translate',
  text: 'Metropolis',
  model: 'm',
  translate_from: 'en',
  translate_to: 'fr',
  bazarr_url: 'http://bazarr:6767/',
  transcriber_url: 'http://transcriber:8080',
};
const run = (name, options) => runNode(`subtitle-commands/${name}.js`, options);

// --- Check the answer -------------------------------------------------------

const ANSWER = {
  title: 'The Gold Rush',
  written: 'Potera za zlatom',
  media_type: null,
  year: null,
  season: null,
  episode: null,
  from: null,
  several: false,
};
const check = async (answer = {}, settings = {}) =>
  (
    await run('check-the-answer', {
      input: [{ choices: [{ message: { content: JSON.stringify({ ...ANSWER, ...answer }) } }] }],
      nodes: { Settings: [{ ...SETTINGS, ...settings }] },
    })
  )[0];

test('the answer of the model becomes a request with both titles', async () => {
  assert.deepEqual(await check(), {
    ok: true,
    request: {
      command: 'translate',
      titles: ['The Gold Rush', 'Potera za zlatom'],
      media: null,
      year: null,
      season: null,
      episode: null,
      from: 'en',
      to: 'fr',
      language: null,
    },
  });
  assert.equal((await check({ season: 2 })).request.media, 'tv');
  assert.equal((await check({ media_type: 'movie' })).request.media, 'movie');
});

test('what cannot be done is refused with a reason', async () => {
  assert.match((await check({ title: null, written: ' ' })).reply, /which title you mean/);
  assert.match((await check({ several: true })).reply, /^One at a time/);
  assert.match((await check({ episode: 3 })).reply, /which season/);
  assert.match((await check({ season: -1 })).reply, /valid season/);
  assert.match((await check({ season: 1, episode: 0 })).reply, /valid episode/);
  for (const year of [2200, 1500, 0, '1927']) assert.match((await check({ year })).reply, /valid year/);
  assert.equal((await check({ year: 1927 })).request.year, 1927);
});

test('only /translate needs the language settings', async () => {
  assert.match((await check({}, { translate_to: '' })).reply, /turned off/);
  assert.match((await check({}, { translate_to: 'en' })).reply, /not set up correctly/);
  assert.match((await check({}, { translate_to: 'fre' })).reply, /not set up correctly/);
  assert.equal((await check({}, { command: 'subtitles', translate_to: '' })).ok, true);
});

test('a language named in the message gets past a setting that cannot be used', async () => {
  // Translating into English, with nothing set to translate from.
  assert.equal((await check({ from: 'ja' }, { translate_to: 'en' })).request.from, 'ja');
  assert.equal((await check({ from: 'ja' }, { translate_from: 'eng' })).request.from, 'ja');
  // The setting is still needed when the message names none, or one of no use.
  assert.match((await check({}, { translate_from: 'eng' })).reply, /not set up correctly/);
  assert.match((await check({ from: 'en' }, { translate_to: 'en' })).reply, /not set up correctly/);
  assert.match((await check({ from: 'japanese' }, { translate_to: 'en' })).reply, /not set up correctly/);
  // What is translated into has to be right in any case.
  assert.match((await check({ from: 'ja' }, { translate_to: 'fre' })).reply, /not set up correctly/);
});

test('a language named in the message is translated from, in place of the setting', async () => {
  assert.equal((await check({ from: 'ja' })).request.from, 'ja');
  assert.equal((await check({ from: ' JA ' })).request.from, 'ja');
  assert.equal((await check({ from: 'ja' }, { translate_from: 'de' })).request.from, 'ja');
  // Naming the usual one changes nothing.
  assert.equal((await check({ from: 'en' })).request.from, 'en');
});

test('without a language that can be used, the setting stays', async () => {
  assert.equal((await check({ from: null })).request.from, 'en');
  assert.equal((await check({}, { translate_from: 'de' })).request.from, 'de');
  // An answer of a model that does not know the field.
  assert.equal((await check({ from: undefined })).request.from, 'en');
  // Not a two-letter code, or the language to translate to.
  for (const from of ['', 'japanese', 'jpn', 'j', 12, 'fr']) assert.equal((await check({ from })).request.from, 'en');
});

test('the prompt asks for the language to translate from, and the format has a place for it', async () => {
  const [{ body }] = await run('prompt-and-answer-format', { nodes: { Settings: [SETTINGS] } });
  assert.match(body.messages[0].content, /^- from: .*Never guess\.$/m);
  const { schema } = body.response_format.json_schema;
  assert.deepEqual(schema.properties.from, { type: ['string', 'null'] });
  // Strict structured output needs every property listed as required.
  assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort());
});

test('an answer that cannot be read is refused', async () => {
  const [out] = await run('check-the-answer', {
    input: [{ choices: [{ message: { content: 'hm' } }] }],
    nodes: { Settings: [SETTINGS] },
  });
  assert.equal(out.ok, false);
});

// --- Find the title ---------------------------------------------------------

const FILMS = [
  { id: 1, title: 'The Gold Rush', year: 1925, hasFile: true, alternateTitles: [{ title: 'Potera za zlatom' }] },
  { id: 2, title: 'Saltmarsh', year: 2021, hasFile: true },
  { id: 3, title: 'Saltmarsh: Part Two', year: 2023, hasFile: true },
  { id: 4, title: 'Not Here Yet', year: 2025, hasFile: false },
];
const SHOWS = [
  { id: 1, title: 'Captain Orbit (2005)', year: 2005, statistics: { episodeFileCount: 3 } },
  { id: 2, title: 'Saltmarsh', year: 2024, statistics: { episodeFileCount: 3 } },
];
const find = async (titles, request = {}, films = FILMS, shows = SHOWS) =>
  (
    await run('find-the-title', {
      nodes: {
        Settings: [SETTINGS],
        'Check the answer': [
          {
            request: {
              command: 'translate',
              titles: [titles].flat(),
              media: null,
              year: null,
              season: null,
              episode: null,
              ...request,
            },
          },
        ],
        'Get the films': films,
        'Get the shows': shows,
      },
    })
  )[0];

test('a film is found by its title, another title of it, or a part of it', async () => {
  for (const title of ['the gold rush', 'Potera za zlatom', 'Gold Rush', ['Nothing', 'Potera za zlatom']]) {
    const out = await find(title);
    assert.equal(out.name, 'The Gold Rush (1925)');
    assert.equal(out.lookup_url, 'http://bazarr:6767/api/movies?radarrid[]=1');
  }
});

test('an exact title wins over one that only contains it', async () => {
  assert.equal((await find('Saltmarsh', { media: 'movie' })).id, 2);
  assert.equal((await find('Saltmarsh', { year: 2021 })).id, 2);
});

test('a film and a show with the same title have to be told apart', async () => {
  const { ok, reply } = await find('Saltmarsh');
  assert.equal(ok, false);
  assert.match(reply, /• Saltmarsh \(2021\), a film\n• Saltmarsh \(2024\), a show/);
});

test('a show needs a season, and is named with what was asked for', async () => {
  assert.match((await find('Captain Orbit')).reply, /is a show\. Say which season/);
  const out = await find('Captain Orbit', { media: 'tv', season: 2, episode: 3 });
  assert.equal(out.name, 'Captain Orbit (2005) S02E03');
  assert.equal(out.lookup_url, 'http://bazarr:6767/api/episodes?seriesid[]=1');
  assert.equal((await find('Captain Orbit', { media: 'tv', season: 2 })).name, 'Captain Orbit (2005) season 2');
});

test('a title that is missing or not downloaded is said to be', async () => {
  assert.match((await find('Nope')).reply, /couldn't find "Nope"/);
  assert.match((await find('Not Here Yet')).reply, /has not been downloaded yet/);
  assert.match((await find('The Gold Rush', { year: 1999 })).reply, /couldn't find "The Gold Rush \(1999\)"/);
});

test('a library that does not answer is not taken for an empty one', async () => {
  const error = [{ error: { message: 'down' } }];
  assert.match((await find('The Gold Rush', {}, FILMS, error)).reply, /reach Sonarr/);
  assert.equal((await find('The Gold Rush', { media: 'movie' }, FILMS, error)).ok, true);
  assert.match((await find('Saltmarsh', {}, [{}], [{}])).reply, /couldn't find/);
});

// --- Choose what to do ------------------------------------------------------

const sub = (code2, path = `/data/${code2}.srt`, extra = {}) => ({ code2, path, forced: false, hi: false, ...extra });
const miss = (code2, extra = {}) => ({ code2, forced: false, hi: false, ...extra });
const FILM = { media: 'movie', id: 1, title: 'Metropolis (1927)', name: 'Metropolis (1927)', episode: null };
const SEASON = {
  media: 'tv',
  id: 5,
  title: 'Lantern Keeper (2022)',
  name: 'Lantern Keeper (2022) season 2',
  season: 2,
  episode: null,
};
const choose = (command, found, data, profileId = 1) =>
  run('choose-what-to-do', {
    nodes: {
      'Check the answer': [{ request: { command, from: 'en', to: 'fr' } }],
      'Find the title': [found],
      'Ask Bazarr about the title': [{ data }],
      'Ask Bazarr for the profile': [{ data: [{ profileId }] }],
    },
  });
const film = (subtitles, missing_subtitles = []) => [{ radarrId: 1, subtitles, missing_subtitles }];
const episode = (number, subtitles, missing_subtitles = [], season = 2) => ({
  sonarrEpisodeId: season * 100 + number,
  season,
  episode: number,
  subtitles,
  missing_subtitles,
});

test('/translate takes the English file, rather without descriptions of sounds', async () => {
  const [out] = await choose('translate', FILM, film([sub('en', '/hi.srt', { hi: true }), sub('en', '/plain.srt')]));
  assert.equal(out.path, '/plain.srt');
  assert.equal(out.lock_key, 'couchcall:subtitle-command:translate:movie:1');
  assert.deepEqual([out.from_name, out.to_name], ['English', 'French']);
});

test('/translate from another language takes the file in that language', async () => {
  const data = film([sub('en', '/en.srt'), sub('ja', '/ja.srt')]);
  const from = (language) =>
    run('choose-what-to-do', {
      nodes: {
        'Check the answer': [{ request: { command: 'translate', from: language, to: 'fr' } }],
        'Find the title': [FILM],
        'Ask Bazarr about the title': [{ data }],
        'Ask Bazarr for the profile': [{ data: [{ profileId: 1 }] }],
      },
    }).then((items) => items[0]);
  const out = await from('ja');
  assert.equal(out.path, '/ja.srt');
  assert.deepEqual([out.from_name, out.to_name], ['Japanese', 'French']);
  assert.match((await from('de')).reply, /has no German subtitles to translate/);
});

test('/translate fails without an English file of its own, and says why', async () => {
  const reply = async (subtitles) => (await choose('translate', FILM, film(subtitles)))[0].reply;
  assert.match(await reply([]), /has no English subtitles to translate\. Send "\/subtitles Metropolis \(1927\)"/);
  assert.match(await reply([sub('en', '/f.srt', { forced: true })]), /has no English subtitles/);
  assert.match(await reply([sub('en', null)]), /only inside the video file/);
  assert.match(await reply([sub('en'), sub('fr')]), /already has French subtitles/);
});

test('/translate takes the episodes of a season that can be done and names the others', async () => {
  const out = await choose('translate', SEASON, [
    episode(4, [sub('en', null)]),
    episode(3, []),
    episode(2, [sub('en'), sub('fr')]),
    episode(1, [sub('en')]),
    episode(1, [sub('en')], [], 1),
  ]);
  assert.deepEqual(
    out.map(({ name, series_id }) => [name, series_id]),
    [['Lantern Keeper (2022) S02E01', 5]],
  );
  assert.deepEqual(out[0].skipped, [
    '• French subtitles are already there: S02E02',
    '• English subtitles only inside the video file: S02E04',
    '• No English subtitles: S02E03',
  ]);
  const [none] = await choose('translate', SEASON, [episode(1, []), episode(2, [])]);
  assert.match(none.reply, /^Nothing to translate .*\n• No English subtitles: S02E01 and S02E02$/);
});

test('/subtitles takes what Bazarr misses', async () => {
  const [out] = await choose('subtitles', FILM, film([], [miss('en'), miss('fr', { hi: true })]));
  assert.deepEqual(
    out.searches.map(({ label }) => label),
    ['English', 'French (hearing impaired)'],
  );
  const [has] = await choose('subtitles', FILM, film([sub('en'), sub('fr')]));
  assert.equal(has.reply, 'No subtitles are missing for Metropolis (1927). It has English and French.');
  const [off] = await choose('subtitles', FILM, film([]), null);
  assert.match(off.reply, /Subtitles are turned off/);
});

test('a title or season that Bazarr does not list is said to be', async () => {
  assert.match((await choose('subtitles', FILM, []))[0].reply, /does not list/);
  assert.match((await choose('translate', SEASON, [episode(1, [], [], 1)]))[0].reply, /has not been downloaded/);
});

// --- Leave out what is running ----------------------------------------------

test('what another command is busy with is left out', async () => {
  const items = [1, 2].map((id) => ({
    id,
    lock_key: `key${id}`,
    skipped: [],
    from_name: 'English',
    to_name: 'French',
  }));
  const leave = (counts) =>
    run('leave-out-what-is-running', {
      input: Object.entries(counts).map(([key, count]) => ({ [key]: count })),
      nodes: {
        'Check the answer': [{ request: { command: 'translate' } }],
        'Find the title': [SEASON],
        'Choose what to do': items,
      },
    });
  const out = await leave({ key1: 2, key2: 1 });
  assert.deepEqual(
    out.map(({ id }) => id),
    [2],
  );
  assert.match(out[0].text, /season 2, 1 episode, from English to French\.$/);
  assert.match((await leave({ key1: 2, key2: 3 }))[0].reply, /already translating/);
  // The first could not be counted: its place must not be taken for the second.
  assert.deepEqual(
    (await leave({ key2: 1 })).map(({ id }) => id),
    [2],
  );
});

// --- The search -------------------------------------------------------------

const ITEM = {
  media: 'movie',
  id: 1,
  series_id: null,
  short: 'Metropolis (1927)',
  searches: [
    { code2: 'en', forced: false, hi: false, label: 'English' },
    { code2: 'fr', forced: false, hi: false, label: 'French' },
  ],
  lock_seconds: 3840,
};

test('there is one search for each missing subtitle', async () => {
  const urls = async (item, notes = [{}, {}]) =>
    (
      await run('one-search-for-each', {
        input: notes,
        nodes: { Settings: [SETTINGS], 'Leave out what is running': [item], 'What to note': [{}, {}] },
      })
    ).map(({ url }) => url);
  assert.deepEqual(await urls(ITEM), [
    'http://bazarr:6767/api/movies/subtitles?radarrid=1&language=en&forced=False&hi=False',
    'http://bazarr:6767/api/movies/subtitles?radarrid=1&language=fr&forced=False&hi=False',
  ]);
  assert.match((await urls({ ...ITEM, media: 'tv', series_id: 5 }))[0], /episodes\/subtitles\?seriesid=5&episodeid=1&/);
  // A note is missing, so what comes in would be translated.
  assert.deepEqual(await urls(ITEM, [{}]), []);
});

const look = async (
  missing,
  { jobs = [], runIndex = 0, found = FILM, search = [{}, {}], items = [ITEM], subtitles } = {},
) =>
  (
    await run('check-the-subtitles', {
      runIndex,
      nodes: {
        'Find the title': [found],
        'Leave out what is running': items,
        Search: search,
        'Ask what Bazarr is doing': [{ data: jobs }],
        'Ask Bazarr again': [
          {
            data: items.map((item) => ({
              [item.media === 'movie' ? 'radarrId' : 'sonarrEpisodeId']: item.id,
              missing_subtitles: missing,
              // Unless a test says otherwise, what is not missing is there.
              subtitles:
                subtitles ??
                ['en', 'fr'].filter((code2) => !missing.some((one) => one.code2 === code2)).map((code2) => sub(code2)),
            })),
          },
        ],
      },
    })
  )[0];

test('the outcome waits until no search is left in the queue of Bazarr', async () => {
  for (const job of [
    { status: 'pending', job_name: 'Searching subtitles' },
    { status: 'running', job_name: 'Searching EN for Metropolis' },
  ]) {
    assert.equal((await look([], { jobs: [job] })).state, 'wait');
    // 40 tries, and four more for each of the two searches.
    assert.equal((await look([], { jobs: [job], runIndex: 46 })).state, 'wait');
    assert.match((await look([miss('fr')], { jobs: [job], runIndex: 47 })).text, /still searching/);
  }
  assert.equal((await look([], { jobs: [{ status: 'running', job_name: 'Syncing' }] })).state, 'done');
});

test('the outcome says what was found and what was not', async () => {
  assert.equal((await look([])).text, 'Subtitles added for Metropolis (1927): English and French.');
  assert.match((await look([miss('fr')])).text, /: English\. Not found: French\. There may be none yet/);
  assert.match((await look([miss('en'), miss('fr')])).text, /^No subtitles found .*: English and French\./);
  const items = [1, 2].map((id) => ({ ...ITEM, media: 'tv', id, short: `S02E0${id}` }));
  assert.match(
    (await look([miss('fr')], { found: SEASON, items })).text,
    /season 2: 2 of 4\. Not found:\n• S02E01: French\n• S02E02: French\n/,
  );
  assert.match((await look([], { found: SEASON, items })).text, /all 4 that were missing/);
});

test('a language that Bazarr stopped looking for is not called found', async () => {
  // French meets the cutoff of the profile, so English is not missing any more.
  assert.equal(
    (await look([], { subtitles: [sub('fr')] })).text,
    'Subtitles added for Metropolis (1927): French. No longer needed by the language profile: English.',
  );
  assert.match((await look([], { subtitles: [] })).text, /^No subtitles were added .* English and French\.$/);
  const items = [1, 2].map((id) => ({ ...ITEM, media: 'tv', id, short: `S02E0${id}` }));
  assert.match(
    (await look([], { found: SEASON, items, subtitles: [sub('fr')] })).text,
    /season 2: 2\.\nNo longer needed by the language profile: 2\.$/,
  );
});

test('a subtitle inside the video was not added by the search', async () => {
  const inside = [sub('en', null), sub('fr')];
  assert.match((await look([miss('en')], { subtitles: inside })).text, /: French\. Not found: English\./);
});

test('one for the hearing impaired counts as found, unless the profile rules it out', async () => {
  const subtitles = [sub('en', '/en.hi.srt', { hi: true }), sub('fr')];
  assert.match((await look([], { subtitles })).text, /: English and French\.$/);
  assert.match((await look([miss('en')], { subtitles })).text, /Not found: English\./);
  // A forced one only covers the parts in another language.
  const forced = [sub('en', '/en.forced.srt', { forced: true }), sub('fr')];
  assert.match((await look([], { subtitles: forced })).text, /No longer needed .*: English\.$/);
});

test('a search that Bazarr did not accept is reported at once', async () => {
  assert.match((await look([], { search: [{ error: 'x' }, { error: 'x' }] })).text, /did not accept it/);
});

// --- The translation --------------------------------------------------------

test('the entries from Bazarr become a subtitle file that the subtitles workflow can read', async () => {
  const at = (total_seconds, microseconds = 0) => ({ total_seconds, microseconds });
  const [file] = await run('write-the-subtitle-file', {
    input: [
      {
        data: [
          { content: 'Hello\\Nthere', start: at(1, 500000), end: at(3) },
          { content: 'Bye', start: at(3661), end: at(3662, 7000) },
        ],
      },
    ],
    nodes: {
      'Check the answer': [{ request: { from: 'en' } }],
      'One at a time': [{ id: 12, series_id: null }],
    },
  });
  const [out] = await runNode('subtitles/read-the-message.js', {
    nodes: {
      Settings: [{ ...SETTINGS, skip_if: 'es', wait_minutes: 5, radarr_url: 'http://radarr:7878' }],
      'Translation on command': [file],
    },
  });
  assert.deepEqual(out.entries, [
    { time: '00:00:01,500 --> 00:00:03,000', text: 'Hello\nthere' },
    { time: '01:01:01,000 --> 01:01:02,007', text: 'Bye' },
  ]);
  assert.deepEqual([out.kind, out.media, out.id, out.on_command], ['translate', 'movie', 12, true]);
  // No wait, and only the language to translate to stops it.
  assert.deepEqual([out.wait_seconds, out.stop], [1, ['fr']]);
});

const result = async (answer) =>
  (
    await run('note-the-result', {
      input: [answer],
      nodes: { 'One at a time': [{ short: 'S02E01', name: 'Lantern Keeper S02E01', to_name: 'French' }] },
    })
  )[0];

test('only a translation that Bazarr saved counts as done', async () => {
  assert.equal((await result({ state: 'saved', text: 'Added.' })).saved, true);
  assert.deepEqual(await result({ state: null, text: 'Failed.' }), {
    short: 'S02E01',
    name: 'Lantern Keeper S02E01',
    saved: false,
    text: 'Failed.',
  });
  assert.match((await result({ error: 'x' })).text, /stopped with an error/);
  assert.match((await result({})).text, /in the meantime/);
});

test('a season ends with one message', async () => {
  const sum = async (found, ...input) =>
    (
      await run('sum-up-the-translations', {
        input,
        nodes: { 'Find the title': [found], 'Leave out what is running': [{ to_name: 'French' }] },
      })
    )[0].text;
  const good = { saved: true, text: 'Added.' };
  assert.equal(await sum(FILM, good), 'Added.');
  assert.match(await sum(SEASON, good, good), /season 2: all 2 episodes\.$/);
  assert.match(await sum(SEASON, good, { saved: false, text: 'Failed.' }), /: 1 of 2 episodes\.\n• Failed\.$/);
});

// --- The note that keeps a download from being translated ---------------------

test('the note of /subtitles is the one the subtitles workflow looks for', async () => {
  for (const [media, series_id] of [
    ['movie', ''],
    ['tv', '5'],
  ]) {
    const [note] = await run('what-to-note', {
      nodes: { 'Leave out what is running': [{ media, id: 12, lock_seconds: 3840 }] },
    });
    const [out] = await runNode('subtitles/read-the-message.js', {
      nodes: {
        Settings: [{ ...SETTINGS, radarr_url: 'http://radarr:7878' }],
        'Subtitle from Bazarr': [{ body: { language: 'en', id: '12', series_id, srt: '' } }],
      },
    });
    assert.equal(out.only_download_key, note.key);
    assert.equal(note.seconds, 3840);
  }
});

// --- The connections --------------------------------------------------------

const targets = (name, output, from = workflow) => from.connections[name].main[output].map((to) => to.node);
const node = (name, from = workflow) => from.nodes.find((candidate) => candidate.name === name);

test('the note is there before the search starts, and is never deleted', () => {
  assert.deepEqual(targets('Note: do not translate', 0), ['One search for each']);
  assert.deepEqual(targets('One search for each', 0), ['Search']);
  const deletes = workflow.nodes.filter(({ parameters }) => parameters.operation === 'delete');
  assert.deepEqual(
    deletes.map(({ name }) => name),
    ['Release it'],
  );
});

test('the subtitles workflow looks for the note before it does anything', () => {
  const subtitles = require('../workflows/subtitles.json');
  assert.deepEqual(targets('Worth a look?', 0, subtitles), ['Was only the download asked for?']);
  assert.deepEqual(targets('Was only the download asked for?', 0, subtitles), ['May it be translated?']);
  assert.deepEqual(targets('May it be translated?', 0, subtitles), ['Wait for the other languages']);
  assert.equal(subtitles.connections['May it be translated?'].main[1], undefined);
  assert.equal(node('Translate it').parameters.workflowId.value, subtitles.id);
});

test('both ways end in the outcome, and the title is released after it', () => {
  assert.deepEqual(targets('Look again?', 1), ['Outcome for MCP?']);
  assert.deepEqual(targets('Sum up the translations', 0), ['Outcome for MCP?']);
  assert.deepEqual(targets('Outcome for MCP?', 1), ['Say how it went']);
  assert.deepEqual(targets('Say how it went', 0), ['What to release']);
  assert.equal(node('Say how it went').onError, 'continueRegularOutput');
});

test('when the note cannot be written, the title is released before the reply', () => {
  assert.deepEqual(targets('Note: do not translate', 1), ['What to release']);
  assert.deepEqual(targets('What to release', 0), ['Release it']);
  // A release that fails as well must not keep the reply from being sent.
  assert.equal(node('Release it').onError, 'continueRegularOutput');
  assert.deepEqual(targets('Release it', 0), ['Broken off?']);
  const [condition] = node('Broken off?').parameters.conditions.conditions;
  assert.equal(condition.leftValue, "={{ $('Say how it went').isExecuted || $('Note how it went').isExecuted }}");
  assert.equal(condition.operator.operation, 'false');
  assert.deepEqual(targets('Broken off?', 0), ['Reply: Valkey failed']);
});

test('the answer goes only to the chat that sent the command', () => {
  const senders = workflow.nodes.filter(({ type }) => type === 'n8n-nodes-base.telegram');
  assert.equal(senders.length, 4);
  for (const { parameters } of senders) {
    assert.equal(parameters.chatId, "={{ $('Settings').first().json.chat_id }}");
  }
});

// --- /transcribe ------------------------------------------------------------

test('/transcribe takes the language spoken only when the message names it', async () => {
  const transcribe = { command: 'transcribe', translate_to: '' };
  assert.equal((await check({}, transcribe)).request.language, null);
  assert.equal((await check({ from: ' DE ' }, transcribe)).request.language, 'de');
  // The language to translate to may well be the one spoken.
  assert.equal((await check({ from: 'fr' }, { command: 'transcribe' })).request.language, 'fr');
  for (const from of ['german', 'deu', 7]) assert.equal((await check({ from }, transcribe)).request.language, null);
  // The other commands have no use for it.
  assert.equal((await check({ from: 'de' })).request.language, null);
  assert.match((await check({}, { ...transcribe, transcriber_url: ' ' })).reply, /TRANSCRIBER_URL is not set/);
});

test('the prompt of /transcribe asks for the language spoken', async () => {
  const prompt = async (command) =>
    (await run('prompt-and-answer-format', { nodes: { Settings: [{ ...SETTINGS, command }] } }))[0].body.messages[0]
      .content;
  assert.match(await prompt('transcribe'), /^- from: the language spoken in the video.*Never guess\.$/m);
  assert.match(await prompt('translate'), /^- from: the language the message asks to translate/m);
  assert.match(await prompt('subtitles'), /^- from: the language the message asks to translate/m);
});

test('/transcribe does one film or one episode, not a season', async () => {
  const season = await find('Captain Orbit', { command: 'transcribe', media: 'tv', season: 2 });
  assert.match(season.reply, /^One episode at a time.*"\/transcribe Captain Orbit \(2005\) S02E01"/);
  // Without a season, the example is one it can do.
  assert.equal(
    (await find('Captain Orbit', { command: 'transcribe' })).reply,
    'Captain Orbit (2005) is a show. Say which episode, for example "/transcribe Captain Orbit (2005) S01E03".',
  );
  assert.match((await find('Captain Orbit', { command: 'translate' })).reply, /season 1" or "\/translate .* S01E03"/);
  assert.equal((await find('Captain Orbit', { command: 'transcribe', media: 'tv', season: 2, episode: 3 })).ok, true);
  assert.equal((await find('The Gold Rush', { command: 'transcribe' })).ok, true);
});

const listen = (language, data, found = FILM) =>
  run('choose-what-to-do', {
    nodes: {
      'Check the answer': [{ request: { command: 'transcribe', from: 'en', to: 'fr', language } }],
      'Find the title': [found],
      'Ask Bazarr about the title': [{ data }],
      'Ask Bazarr for the profile': [{ data: [{}] }],
    },
  }).then((items) => items[0]);

test('/transcribe is given the video file, and the language when one was named', async () => {
  const video = '/data/Media/Films/Metropolis (1927)/Metropolis.mkv';
  const data = [{ ...film([sub('en')])[0], path: video }];
  const out = await listen(null, data);
  assert.deepEqual(
    [out.video, out.language, out.language_name, out.lock_key],
    [video, null, null, 'couchcall:subtitle-command:transcribe:movie:1'],
  );
  assert.ok(out.lock_seconds > 6 * 3600);
  assert.deepEqual([(await listen('de', data)).language, (await listen('de', data)).language_name], ['de', 'German']);

  const one = await listen(null, [{ ...episode(3, []), path: '/data/e3.mkv' }, episode(4, [])], {
    ...SEASON,
    name: 'Lantern Keeper (2022) S02E03',
    episode: 3,
  });
  assert.deepEqual([one.video, one.id, one.series_id], ['/data/e3.mkv', 203, 5]);
});

test('/transcribe is refused without a video, or when the subtitle file is there', async () => {
  assert.match((await listen(null, film([]))).reply, /does not say where the video/);
  const data = [{ ...film([sub('de'), sub('ja', null)])[0], path: '/data/m.mkv' }];
  assert.match((await listen('de', data)).reply, /already has German subtitles/);
  // One inside the video does not stand in the way of a file.
  assert.equal((await listen('ja', data)).ok, true);
});

test('/transcribe says that it starts, and that it is already running', async () => {
  const leave = (count, language_name = null) =>
    run('leave-out-what-is-running', {
      input: [{ key: count }],
      nodes: {
        'Check the answer': [{ request: { command: 'transcribe' } }],
        'Find the title': [FILM],
        'Choose what to do': [{ id: 1, lock_key: 'key', language_name }],
      },
    }).then((items) => items[0]);
  assert.equal(
    (await leave(1)).text,
    "Making subtitles for Metropolis (1927) with AI, from its sound. This takes a while. I'll tell you when they are ready.",
  );
  assert.match((await leave(1, 'German')).text, /from its sound, which I'm told is in German\./);
  assert.match((await leave(2)).reply, /already making subtitles for Metropolis \(1927\) from its sound/);
});

const far = (
  answer,
  {
    runIndex = 1,
    misses = 0,
    shown = null,
    asked,
    wrote,
    item = {},
    settings = {},
    sent = { result: { message_id: 55 } },
  } = {},
) =>
  run('check-the-transcription', {
    input: [answer],
    runIndex,
    nodes: {
      Settings: [{ ...SETTINGS, ...settings }],
      'Find the title': [FILM],
      'Leave out what is running': [{ media: 'movie', id: 1, series_id: null, text: 'Making subtitles.', ...item }],
      'Wait for the transcription': [{ state: 'wait', misses, shown, asked, edit: asked !== undefined }],
      'Say that it starts': [sent],
      ...(wrote === undefined ? {} : { 'Write the progress': [wrote] }),
    },
  }).then((items) => items[0]);
const job = (body, statusCode = 200) => ({ statusCode, body });

test('a transcription that was accepted is waited for', async () => {
  const quiet = { asked: null, edit: false, message_id: 55, message: 'Making subtitles.' };
  assert.deepEqual(await far(job({ id: 'a1', state: 'running' }, 202), { runIndex: 0 }), {
    state: 'wait',
    misses: 0,
    shown: null,
    ...quiet,
  });
  assert.deepEqual(await far(job({ state: 'running' })), { state: 'wait', misses: 0, shown: null, ...quiet });
});

test('a transcription that could not start says why', async () => {
  const start = async (answer) => (await far(answer, { runIndex: 0 })).text;
  assert.match(await start({ error: { message: 'ECONNREFUSED' } }), /couldn't reach the transcriber/);
  assert.match(await start(job({ error: 'the secret is missing or wrong' }, 401)), /does not match TRANSCRIBER_SECRET/);
  assert.match(
    await start(job({ error: 'video is being transcribed: /data/m.mkv, as de' }, 423)),
    /^Subtitles for Metropolis \(1927\) are still being made, by an earlier command/,
  );
  assert.match(
    await start(job({ error: 'the subtitle file is there: /data/m.de.srt' }, 409)),
    /already has these subtitles: the subtitle file is there: \/data\/m\.de\.srt\.$/,
  );
  assert.match(
    await start(job({ error: 'video "/x" is not in /data' }, 400)),
    /couldn't start making subtitles for Metropolis \(1927\): video "\/x" is not in \/data\.$/,
  );
  assert.match(await start(job('oops', 500)), /the transcriber answered 500\.$/);
  // Accepted, but without the name of the job there is nothing to ask for.
  assert.match(await start(job({}, 202)), /couldn't start/);
  assert.equal((await far(job({}, 500), { runIndex: 0 })).saved, false);
});

test('finished subtitles are announced with their language, and Bazarr is told to look', async () => {
  const ready = job({ state: 'done', language: 'de', language_detected: true, subtitle: '/data/m.de.srt' });
  const { edit, message_id, message, ...said } = await far(ready);
  assert.deepEqual([edit, message_id, message], [false, 55, 'Making subtitles.']);
  assert.deepEqual(said, {
    state: 'done',
    text:
      'German subtitles for Metropolis (1927) are ready. They were made with AI from the sound, which I took to be German, so expect mistakes.\n' +
      'Send "/translate Metropolis (1927) from German" to translate them into French.',
    saved: true,
    scan_url: 'http://bazarr:6767/api/movies?radarrid=1&action=scan-disk',
  });

  const told = job({ state: 'done', language: 'en', language_detected: false });
  // English is what /translate takes without being told.
  assert.match(
    (await far(told)).text,
    /from the sound, so expect mistakes\.\nSend "\/translate Metropolis \(1927\)" to/,
  );
  // Nothing to translate into, or already in that language.
  assert.doesNotMatch((await far(told, { settings: { translate_to: '' } })).text, /translate/);
  assert.doesNotMatch((await far(told, { settings: { translate_to: 'en' } })).text, /\/translate/);

  const episode = await far(ready, { item: { media: 'tv', id: 203, series_id: 5 } });
  assert.equal(episode.scan_url, 'http://bazarr:6767/api/series?seriesid=5&action=scan-disk');
});

test('a transcription that failed or was lost is said to be', async () => {
  const failed = await far(job({ state: 'failed', error: 'the video has no sound' }));
  assert.deepEqual(
    [failed.text, failed.saved],
    ["I couldn't make subtitles for Metropolis (1927): the video has no sound.", false],
  );
  assert.match((await far(job({ state: 'failed' }))).text, /: it failed\.$/);
  assert.match((await far(job({ error: 'unknown job' }, 404))).text, /was interrupted: the transcriber was restarted/);
  assert.match((await far(job({}, 401))).text, /does not match TRANSCRIBER_SECRET/);
  assert.match((await far(job({ state: 'running' }), { runIndex: 720 })).text, /takes longer than I wait for/);
});

test('a few answers may be missing before the wait is given up', async () => {
  const none = { error: { message: 'timeout' } };
  const count = async (answer, options) => (({ state, misses }) => ({ state, misses }))(await far(answer, options));
  assert.deepEqual(await count(none), { state: 'wait', misses: 1 });
  assert.deepEqual(await count(job('bad gateway', 502), { misses: 8 }), { state: 'wait', misses: 9 });
  assert.match((await far(none, { misses: 9 })).text, /lost contact with the transcriber.*It may still finish/);
  // An answer in between starts the count again.
  assert.deepEqual(await count(job({ state: 'running' }), { misses: 9 }), { state: 'wait', misses: 0 });
});

test('/transcribe has a way of its own through the workflow', () => {
  assert.deepEqual(targets('Anything left?', 0), ['Start for MCP?']);
  assert.deepEqual(targets('Start for MCP?', 1), ['Say that it starts']);
  assert.deepEqual(targets('Say that it starts', 0), ['Transcribe?']);
  assert.deepEqual(targets('Transcribe?', 0), ['Start the transcription']);
  assert.deepEqual(targets('Transcribe?', 1), ['Search or translate?']);
  assert.deepEqual(targets('Start the transcription', 0), ['Check the transcription']);
  assert.deepEqual(targets('Ask again?', 0), ['Wait for the transcription']);
  assert.deepEqual(targets('Wait for the transcription', 0), ['Ask how far it is']);
  assert.deepEqual(targets('Ask how far it is', 0), ['Check the transcription']);
  // The chat is told whatever comes of telling Bazarr.
  assert.deepEqual(targets('Ask again?', 1), ['Outcome for MCP?', 'Subtitle made?']);
  assert.deepEqual(targets('Subtitle made?', 0), ['Tell Bazarr to look']);
  assert.equal(node('Tell Bazarr to look').onError, 'continueRegularOutput');
});

test('the transcriber is asked with its secret, and any answer of it is read', () => {
  for (const name of ['Start the transcription', 'Ask how far it is']) {
    const { parameters, credentials, onError } = node(name);
    assert.deepEqual(credentials.httpHeaderAuth, { id: 'couchcallTranscriber', name: 'Transcriber secret' });
    assert.deepEqual(parameters.options.response.response, { fullResponse: true, neverError: true });
    assert.equal(onError, 'continueRegularOutput');
    assert.match(parameters.url, /^=\{\{ \$\('Settings'\)\.first\(\)\.json\.transcriber_url/);
  }
  const settings = node('Settings').parameters.assignments.assignments;
  assert.equal(settings.find(({ name }) => name === 'transcriber_url').value, '={{ $env.TRANSCRIBER_URL }}');
});

test('how far a transcription is gets written under the message that it started', async () => {
  const at = (body, options) => far(job({ state: 'running', ...body }), options);
  const out = await at({ stage: 'transcribing', percent: 43, seconds_left: 700 });
  assert.deepEqual(
    [out.state, out.shown, out.asked, out.edit, out.message_id, out.message],
    ['wait', null, '43%, about 12 min left', true, 55, 'Making subtitles.\n43%, about 12 min left'],
  );
  for (const [body, line] of [
    [{ stage: 'extracting', percent: 0 }, 'Taking the sound out of the video'],
    [{ stage: 'writing', percent: 100 }, 'Saving the subtitle file'],
    [{ stage: 'transcribing', percent: 0, seconds_left: null }, '0%'],
    [{ stage: 'transcribing', percent: 50, seconds_left: 30 }, '50%, less than a minute left'],
    [{ stage: 'transcribing', percent: 5, seconds_left: 7500 }, '5%, about 2 h 5 min left'],
    [{ stage: 'transcribing', percent: 5, seconds_left: 7200 }, '5%, about 2 h left'],
    // A guess of more than a day says nothing.
    [{ stage: 'transcribing', percent: 1, seconds_left: 90000 }, '1%'],
  ]) {
    assert.equal((await at(body)).asked, line);
  }
});

test('the message is rewritten only when its second line changes', async () => {
  const same = await far(job({ state: 'running', stage: 'transcribing', percent: 43 }), { shown: '43%' });
  assert.deepEqual([same.edit, same.shown], [false, '43%']);
  // An answer that says nothing new, or none at all, keeps the line.
  assert.deepEqual(
    [(await far(job({ state: 'running' }), { shown: '43%' })).edit, (await far({ error: {} }, { shown: '43%' })).shown],
    [false, '43%'],
  );
  // Without the first message there is nothing to rewrite.
  const lost = await far(job({ state: 'running', stage: 'transcribing', percent: 43 }), { sent: { error: {} } });
  assert.deepEqual([lost.edit, lost.shown, lost.message_id], [false, null, null]);
});

test('a line that Telegram did not take is sent again', async () => {
  const again = (wrote) =>
    far(job({ state: 'running', stage: 'extracting' }), { asked: 'Taking the sound out of the video', wrote });
  const line = 'Taking the sound out of the video';
  // It failed, or was never tried: the same line is sent once more.
  for (const wrote of [{ error: 'Bad Gateway' }, undefined]) {
    const out = await again(wrote);
    assert.deepEqual([out.state, out.shown, out.asked, out.edit], ['wait', null, line, true]);
  }
  // Telegram took it, or says the message already reads so: nothing to send.
  for (const wrote of [{ ok: true, result: { message_id: 55 } }, { error: 'Bad Request: message is not modified' }]) {
    const out = await again(wrote);
    assert.deepEqual([out.shown, out.asked, out.edit], [line, line, false]);
  }
  // An older success does not count for a line that was not asked for since.
  const old = await far(job({ state: 'running', stage: 'transcribing', percent: 43 }), {
    shown: '42%',
    wrote: { result: {} },
  });
  assert.deepEqual([old.shown, old.asked, old.edit], ['42%', '43%', true]);
});

test('the second line is taken away when the work has ended', async () => {
  const ended = await far(job({ state: 'done', language: 'de' }), { shown: '96%, about 1 min left' });
  assert.deepEqual([ended.edit, ended.message], [true, 'Making subtitles.']);
  const failed = await far(job({ state: 'failed', error: 'no' }), { shown: '10%' });
  assert.deepEqual([failed.edit, failed.message], [true, 'Making subtitles.']);
});

test('the progress is written beside the wait, and never holds it up', () => {
  assert.deepEqual(targets('Check the transcription', 0), ['Ask again?', 'Progress to write?']);
  assert.deepEqual(targets('Progress to write?', 0), ['Progress for MCP?']);
  assert.deepEqual(targets('Progress for MCP?', 1), ['Write the progress']);
  assert.equal(workflow.connections['Write the progress'], undefined);
  // n8n runs the upper branch first, so the line is written before the next
  // check asks whether Telegram took it.
  assert.ok(node('Progress to write?').position[1] < node('Ask again?').position[1]);
  const { parameters, onError } = node('Write the progress');
  assert.equal(parameters.operation, 'editMessageText');
  assert.equal(parameters.messageId, '={{ $json.message_id }}');
  assert.equal(onError, 'continueRegularOutput');
});
