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
  assert.deepEqual(targets('Look again?', 1), ['Say how it went']);
  assert.deepEqual(targets('Sum up the translations', 0), ['Say how it went']);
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
  assert.equal(condition.leftValue, "={{ $('Say how it went').isExecuted }}");
  assert.equal(condition.operator.operation, 'false');
  assert.deepEqual(targets('Broken off?', 0), ['Reply: Valkey failed']);
});

test('the answer goes only to the chat that sent the command', () => {
  const senders = workflow.nodes.filter(({ type }) => type === 'n8n-nodes-base.telegram');
  assert.equal(senders.length, 3);
  for (const { parameters } of senders) {
    assert.equal(parameters.chatId, "={{ $('Settings').first().json.chat_id }}");
  }
});
