'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const SETTINGS = {
  translate_from: 'en',
  translate_to: 'sr',
  skip_if: 'hr,bs',
  wait_minutes: 5,
  model: 'anthropic/claude-sonnet-5.5',
  note: 'Latin script',
  entries_per_call: 300,
  bazarr_url: 'http://bazarr:6767',
  radarr_url: 'http://radarr:7878',
  allowed_chat_ids: '100,200',
};

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:02,500',
  'Hello.',
  '',
  '2',
  '00:00:03,000 --> 00:00:05,000',
  '<i>Where are you</i>',
  'going?',
  '',
  '3',
  '00:00:06,000 --> 00:00:07,000',
  '1984',
  '',
].join('\n');

// --- Read the message -------------------------------------------------------

const read = (body = {}, settings = {}) =>
  runNode('subtitles/read-the-message.js', {
    nodes: {
      Settings: [{ ...SETTINGS, ...settings }],
      'Subtitle from Bazarr': [{ body: { language: 'en', id: '12', srt: SRT, ...body } }],
    },
  }).then((items) => items[0]);

test('an English subtitle of a film is taken for translation', async () => {
  const out = await read();
  assert.equal(out.kind, 'translate');
  assert.equal(out.media, 'movie');
  assert.equal(out.id, 12);
  assert.equal(out.series_id, null);
  assert.deepEqual([out.from, out.to, out.wait_seconds], ['en', 'sr', 300]);
  assert.equal(out.lookup_url, 'http://bazarr:6767/api/movies?radarrid[]=12');
  assert.equal(out.film_url, 'http://radarr:7878/api/v3/movie/12');
  assert.equal(out.show_url, null);
  assert.equal(out.upload_url, 'http://bazarr:6767/api/movies/subtitles?radarrid=12&language=sr&forced=false&hi=false');
});

test('a subtitle that comes with the id of a show belongs to an episode', async () => {
  const out = await read({ id: '77', series_id: '5' }, { bazarr_url: 'http://bazarr:6767/' });
  assert.equal(out.media, 'episode');
  assert.deepEqual([out.id, out.series_id], [77, 5]);
  assert.equal(out.lookup_url, 'http://bazarr:6767/api/episodes?episodeid[]=77');
  assert.equal(out.show_url, 'http://bazarr:6767/api/series?seriesid[]=5');
  assert.equal(out.film_url, null);
  assert.equal(
    out.upload_url,
    'http://bazarr:6767/api/episodes/subtitles?seriesid=5&episodeid=77&language=sr&forced=false&hi=false',
  );
  // What Bazarr sends for a film when the id of a show is asked for anyway.
  for (const series_id of ['', 'None', '0', undefined]) assert.equal((await read({ series_id })).media, 'movie');
});

test('the file is read into entries with their times', async () => {
  const { entries } = await read();
  assert.deepEqual(entries, [
    { time: '00:00:01,000 --> 00:00:02,500', text: 'Hello.' },
    { time: '00:00:03,000 --> 00:00:05,000', text: '<i>Where are you</i>\ngoing?' },
    // A text that is only a number is kept: only the number before a time is dropped.
    { time: '00:00:06,000 --> 00:00:07,000', text: '1984' },
  ]);
});

test('Windows line ends, a byte order mark and missing numbers do not disturb reading', async () => {
  const srt = '﻿00:00:01,000 --> 00:00:02,000\r\nOne\r\n\r\n00:00:03.000 --> 00:00:04.000 X1:10\r\n\r\nTwo\r\n';
  assert.deepEqual((await read({ srt })).entries, [
    { time: '00:00:01,000 --> 00:00:02,000', text: 'One' },
    { time: '00:00:03.000 --> 00:00:04.000 X1:10', text: 'Two' },
  ]);
  assert.deepEqual((await read({ srt: 'not a subtitle file' })).entries, []);
  assert.deepEqual((await read({ srt: undefined })).entries, []);
});

test('the languages that stop a translation are the target and those of the setting', async () => {
  assert.deepEqual((await read()).stop, ['sr', 'hr', 'bs']);
  assert.deepEqual((await read({}, { skip_if: ' HR , sr,, croatian, b$ ' })).stop, ['sr', 'hr']);
  // A three-letter code matches nothing Bazarr lists, so it is not taken.
  assert.deepEqual((await read({}, { skip_if: 'hrv,bs,fra' })).stop, ['sr', 'bs']);
  assert.deepEqual((await read({}, { skip_if: null })).stop, ['sr']);
});

test('the wait comes from the setting, and is five minutes when that cannot be used', async () => {
  assert.equal((await read({}, { wait_minutes: 1.5 })).wait_seconds, 90);
  assert.equal((await read({}, { wait_minutes: 0 })).wait_seconds, 1);
  for (const wait_minutes of [NaN, -1, undefined]) assert.equal((await read({}, { wait_minutes })).wait_seconds, 300);
});

test('a hearing-impaired subtitle is translated, a forced one is not', async () => {
  assert.equal((await read({ language: 'en:hi' })).kind, 'translate');
  assert.equal((await read({ language: 'EN' })).kind, 'translate');
  assert.equal((await read({ language: 'en:forced' })).kind, 'ignore');
});

test('everything else is ignored', async () => {
  // Another language, such as the translation itself when Bazarr reports it.
  assert.equal((await read({ language: 'sr' })).kind, 'ignore');
  assert.equal((await read({ language: undefined })).kind, 'ignore');
  for (const id of [undefined, '', 'None', '0', '-3', '1.5']) assert.equal((await read({ id })).kind, 'ignore');
  // No language to translate to: the feature is off.
  for (const translate_to of ['', null, undefined, '  '])
    assert.equal((await read({}, { translate_to })).kind, 'ignore');
  assert.equal((await read({}, { translate_to: 'serbian' })).kind, 'ignore');
  assert.equal((await read({}, { translate_to: 'srp' })).kind, 'ignore');
  assert.equal((await read({ language: 'eng' }, { translate_from: 'eng' })).kind, 'ignore');
  assert.equal((await read({}, { translate_to: 'en' })).kind, 'ignore');
  assert.equal((await read({}, { translate_from: 'e n' })).kind, 'ignore');
});

test('the language to translate from is English unless set', async () => {
  assert.equal((await read({}, { translate_from: '' })).from, 'en');
  assert.equal((await read({ language: 'fr' }, { translate_from: 'FR' })).from, 'fr');
});

const onCommand = (file = {}, settings = {}) =>
  runNode('subtitles/read-the-message.js', {
    nodes: {
      Settings: [{ ...SETTINGS, ...settings }],
      'Translation on command': [{ language: 'ja', id: 12, series_id: null, srt: SRT, ...file }],
    },
  }).then((items) => items[0]);

test('on command, the subtitle is translated from the language it is in', async () => {
  const out = await onCommand();
  assert.deepEqual([out.kind, out.from, out.to, out.on_command], ['translate', 'ja', 'sr', true]);
  assert.equal((await onCommand({ language: 'ja:hi' })).from, 'ja');
  assert.equal((await onCommand({ language: 'en' })).from, 'en');
  // The language to translate to, and a file that is not the whole dialogue.
  assert.equal((await onCommand({ language: 'sr' })).kind, 'ignore');
  assert.equal((await onCommand({ language: 'ja:forced' })).kind, 'ignore');
  // Without a code that can be used, the setting decides, as before.
  assert.equal((await onCommand({ language: 'jpn' })).kind, 'ignore');
});

test('what Bazarr saves in another language is still ignored', async () => {
  assert.equal((await read({ language: 'ja' })).kind, 'ignore');
});

// --- Decide what to do ------------------------------------------------------

const ENTRIES = [
  { time: '00:00:01,000 --> 00:00:02,500', text: 'Hello.' },
  { time: '00:00:03,000 --> 00:00:05,000', text: '<i>Where are you</i>\ngoing?' },
  { time: '00:00:06,000 --> 00:00:07,000', text: '' },
  { time: '00:00:08,000 --> 00:00:09,000', text: 'Bye.' },
];
const MESSAGE = { media: 'movie', id: 12, from: 'en', to: 'sr', stop: ['sr', 'hr', 'bs'], entries: ENTRIES };
const sub = (code2, more = {}) => ({ code2, path: `/data/x.${code2}.srt`, forced: false, ...more });

const decide = ({
  message = {},
  title = { title: 'Saltmarsh', year: '2021', subtitles: [sub('en')] },
  film,
  show,
} = {}) =>
  runNode('subtitles/decide-what-to-do.js', {
    nodes: {
      'Read the message': [{ ...MESSAGE, ...message }],
      'Ask Bazarr what the title has': [{ data: title === null ? [] : [title] }],
      ...(show === undefined ? { 'Get the film': [film ?? { title: 'Saltmarsh', year: 2021, tmdbId: 438631 }] } : {}),
      ...(show === undefined ? {} : { 'Get the show': [{ data: show === null ? [] : [show] }] }),
    },
  });

test('a film with only English is translated, and the chat that asked for it is looked up', async () => {
  assert.deepEqual(await decide(), [
    {
      action: 'translate',
      name: 'Saltmarsh (2021)',
      from_name: 'English',
      to_name: 'Serbian',
      text: 'Starting AI-powered translation of the subtitles for Saltmarsh (2021), from English to Serbian.',
      who_key: 'couchcall:who:movie:438631',
      translate_key: 'couchcall:translate:movie:438631',
    },
  ]);
});

test('an episode is named with its show, and looked up under its season and itself', async () => {
  const out = await decide({
    message: { media: 'episode', id: 77, series_id: 5 },
    title: { season: 2, episode: 3, subtitles: [sub('en')] },
    show: { title: 'Lantern Keeper', year: '2022', tvdbId: 371980 },
  });
  assert.deepEqual(
    out.map((item) => item.who_key),
    ['couchcall:who:tv:371980:s2', 'couchcall:who:tv:371980:s2:e3'],
  );
  assert.ok(out.every((item) => item.action === 'translate' && item.name === 'Lantern Keeper (2022) S02E03'));
});

test('a wanted language that is already there stops the translation', async () => {
  for (const code2 of ['hr', 'bs', 'sr', 'HR']) {
    assert.deepEqual(await decide({ title: { title: 'Saltmarsh', subtitles: [sub('en'), sub(code2)] } }), [
      { action: 'stop' },
    ]);
  }
  // Also when it is inside the video file, which Bazarr lists without a path.
  assert.deepEqual(await decide({ title: { title: 'Saltmarsh', subtitles: [sub('hr', { path: null })] } }), [
    { action: 'stop' },
  ]);
});

test('a forced subtitle and other languages do not stop it', async () => {
  const subtitles = [sub('en'), sub('hr', { forced: true }), sub('fr'), { path: '/data/x.srt' }];
  assert.equal((await decide({ title: { title: 'Saltmarsh', year: '2021', subtitles } }))[0].action, 'translate');
  assert.equal((await decide({ title: { title: 'Saltmarsh', year: '2021' } }))[0].action, 'translate');
});

test('the year is not written twice, and a missing detail does not break the name', async () => {
  assert.equal(
    (await decide({ film: { title: 'Saltmarsh (2021)', year: 2021, tmdbId: 1 } }))[0].name,
    'Saltmarsh (2021)',
  );
  // Radarr answered with nothing usable: the title Bazarr knows is used, and no chat is looked up.
  const [out] = await decide({ film: {} });
  assert.deepEqual([out.name, out.who_key], ['Saltmarsh (2021)', null]);
  const [episode] = await decide({
    message: { media: 'episode' },
    title: { season: 1, episode: 10, subtitles: [] },
    show: null,
  });
  assert.deepEqual([episode.name, episode.who_key], ['an episode S01E10', null]);
});

test('a file with no text is reported, to the chat that asked', async () => {
  const entries = [{ time: '00:00:01,000 --> 00:00:02,000', text: '' }];
  for (const list of [entries, []]) {
    assert.deepEqual(await decide({ message: { entries: list } }), [
      {
        action: 'fail',
        name: 'Saltmarsh (2021)',
        from_name: 'English',
        to_name: 'Serbian',
        text: 'AI-powered translation failed for Saltmarsh (2021): the English subtitle file could not be read.',
        who_key: 'couchcall:who:movie:438631',
        translate_key: 'couchcall:translate:movie:438631',
      },
    ]);
  }
});

test('a title Bazarr does not list is reported', async () => {
  const [out] = await decide({ title: null });
  assert.equal(out.action, 'fail');
  assert.equal(out.who_key, null);
  assert.match(out.text, /Bazarr does not list the title/);
});

test('a language code without a known name is written as it is', async () => {
  const [out] = await decide({ message: { to: 'zz', stop: ['zz'] } });
  assert.match(out.text, /from English to zz\.$/);
});

// --- Choose the chats -------------------------------------------------------

const DECIDED = { name: 'Saltmarsh (2021)', from_name: 'English', to_name: 'Serbian', text: 'Starting…' };

const choose = ({ input = [{}], who, allowed = '100,200', decided = DECIDED } = {}) =>
  runNode('subtitles/choose-the-chats.js', {
    input,
    nodes: {
      Settings: [{ ...SETTINGS, allowed_chat_ids: allowed }],
      ...(decided === null ? {} : { 'Decide what to do': [decided] }),
      ...(who === undefined ? {} : { 'Who asked?': who.map((chats) => ({ who: chats })) }),
    },
  });

test('a translation of what only MCP asked for is told to no chat', async () => {
  const who = [['mcp'], []];
  assert.deepEqual(await choose({ input: who.map((chats) => ({ who: chats })), who }), []);
});

test('a chat that asked for the same thing as MCP is told about the translation', async () => {
  const who = [['mcp', '555']];
  assert.deepEqual(await choose({ input: who.map((chats) => ({ who: chats })), who }), [
    { chat_id: 555, text: 'Starting…' },
  ]);
});

test('the first message goes to every chat that asked, each once', async () => {
  const who = [['555', '777'], ['777', '888'], []];
  assert.deepEqual(await choose({ input: who.map((chats) => ({ who: chats })), who }), [
    { chat_id: 555, text: 'Starting…' },
    { chat_id: 777, text: 'Starting…' },
    { chat_id: 888, text: 'Starting…' },
  ]);
});

test('a later message carries its own text to the same chats', async () => {
  assert.deepEqual(await choose({ input: [{ state: 'saved', text: 'Added.' }], who: [['555']] }), [
    { chat_id: 555, text: 'Added.' },
  ]);
});

test('with no note of who asked, the first usable allowed chat is told', async () => {
  for (const who of [[[]], [undefined], [['abc', '0']], ['no list']]) {
    assert.deepEqual(await choose({ who }), [{ chat_id: 100, text: 'Starting…' }]);
  }
  assert.equal((await choose({ who: [[]], allowed: 'bad, 0 ,-1001234567890,7' }))[0].chat_id, -1001234567890);
});

test('a failure before the title is known goes to the first allowed chat', async () => {
  // Neither the decision nor the lookup of who asked has run.
  assert.deepEqual(await choose({ input: [{ text: 'Could not reach Bazarr.' }], decided: null }), [
    { chat_id: 100, text: 'Could not reach Bazarr.' },
  ]);
});

test('with no chat at all, nothing is sent', async () => {
  for (const allowed of ['', null, 'abc']) assert.deepEqual(await choose({ who: [[]], allowed }), []);
});

// --- Split into calls -------------------------------------------------------

const many = (count) =>
  Array.from({ length: count }, (_, index) => ({ time: `00:00:0${index % 10},000 --> x`, text: `Line ${index + 1}` }));

const split = ({ entries = ENTRIES, settings = {} } = {}) =>
  runNode('subtitles/split-into-calls.js', {
    nodes: {
      Settings: [{ ...SETTINGS, ...settings }],
      'Read the message': [{ ...MESSAGE, entries }],
      'Decide what to do': [DECIDED],
    },
  });

test('a short file is one call, without the entries that have no text', async () => {
  const out = await split();
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].ids, [1, 2, 4]);
  assert.equal(out[0].call, 1);
  const { body } = out[0];
  assert.equal(body.model, 'anthropic/claude-sonnet-5.5');
  assert.deepEqual(JSON.parse(body.messages[1].content), {
    context: [],
    lines: [
      { id: 1, text: 'Hello.' },
      { id: 2, text: '<i>Where are you</i>\ngoing?' },
      { id: 4, text: 'Bye.' },
    ],
  });
  assert.equal(body.response_format.json_schema.strict, true);
  assert.ok(body.max_tokens > 1000 && body.max_tokens <= 64000);
});

test('the prompt names the languages and carries the note', async () => {
  const prompt = (await split())[0].body.messages[0].content;
  assert.match(prompt, /from English to Serbian/);
  assert.match(prompt, /\n- Latin script\n/);
  const without = (await split({ settings: { note: '  ' } }))[0].body.messages[0].content;
  assert.doesNotMatch(without, /\n- \n/);
  assert.doesNotMatch(without, /Latin script/);
});

test('a long file is spread evenly over as few calls as the limit allows', async () => {
  const sizes = async (count, entries_per_call) =>
    (await split({ entries: many(count), settings: { entries_per_call } })).map((item) => item.ids.length);
  assert.deepEqual(await sizes(700, 300), [234, 234, 232]);
  assert.deepEqual(await sizes(1500, 300), [300, 300, 300, 300, 300]);
  assert.deepEqual(await sizes(300, 300), [300]);
  assert.deepEqual(await sizes(301, 300), [151, 150]);
  assert.deepEqual(await sizes(1500, 5000), [1500]);
  // A limit that cannot be used counts as 300.
  for (const limit of [0, -5, 2.5, NaN, undefined]) assert.deepEqual(await sizes(400, limit), [200, 200]);
});

test('every entry is in exactly one call, and a call sees the lines before it', async () => {
  const out = await split({ entries: many(700) });
  assert.deepEqual(
    out.flatMap((item) => item.ids),
    Array.from({ length: 700 }, (_, index) => index + 1),
  );
  assert.deepEqual(JSON.parse(out[0].body.messages[1].content).context, []);
  assert.deepEqual(JSON.parse(out[1].body.messages[1].content).context, [
    'Line 230',
    'Line 231',
    'Line 232',
    'Line 233',
    'Line 234',
  ]);
});

// --- Check the translation --------------------------------------------------

const answer = (lines, more = {}) => ({
  choices: [{ message: { content: typeof lines === 'string' ? lines : JSON.stringify({ lines }) }, ...more }],
});
const CALLS = [
  { call: 1, ids: [1, 2], body: { call: 'first' } },
  { call: 2, ids: [4], body: { call: 'second' } },
];

const check = ({ first, again } = {}) =>
  runNode('subtitles/check-the-translation.js', {
    nodes: {
      'Read the message': [MESSAGE],
      'Decide what to do': [DECIDED],
      'Split into calls': CALLS,
      Translate: first,
      ...(again === undefined ? {} : { 'Translate again': again }),
    },
  });

const FIRST = [
  answer([
    { id: 1, text: 'Zdravo.' },
    { id: 2, text: '<i>Kuda</i>\nideš?' },
  ]),
  answer([{ id: 4, text: 'Ćao.' }]),
];

test('a complete translation becomes a subtitle file with the original times', async () => {
  assert.deepEqual(await check({ first: FIRST }), [
    {
      state: 'done',
      srt: [
        '1\n00:00:01,000 --> 00:00:02,500\nZdravo.\n',
        '2\n00:00:03,000 --> 00:00:05,000\n<i>Kuda</i>\nideš?\n',
        '3\n00:00:06,000 --> 00:00:07,000\n\n',
        '4\n00:00:08,000 --> 00:00:09,000\nĆao.\n',
      ].join('\n'),
    },
  ]);
});

test('an empty line inside a translated text is removed, as it would end the entry', async () => {
  const first = [
    answer([
      { id: 1, text: ' Zdravo. \r\n\r\n Kako si? ' },
      { id: 2, text: 'Kuda?' },
    ]),
    FIRST[1],
  ];
  assert.match((await check({ first }))[0].srt, /\nZdravo\.\nKako si\?\n\n2\n/);
});

test('a call with a missing line is made once more, the others are not', async () => {
  const first = [answer([{ id: 1, text: 'Zdravo.' }]), FIRST[1]];
  assert.deepEqual(await check({ first }), [{ state: 'again', body: { call: 'first' } }]);
});

test('a failed call, a cut-off answer and an unusable line count as missing', async () => {
  const bad = [
    { error: { message: 'timeout' } },
    answer('{"lines":[{"id":1,"text":"Zdr'),
    answer('"just text"'),
    answer([{ id: 1, text: '   ' }, { id: 2, text: 7 }, { id: 9, text: 'not asked for' }, null]),
    {},
  ];
  for (const one of bad) {
    assert.deepEqual(await check({ first: [one, FIRST[1]] }), [{ state: 'again', body: { call: 'first' } }]);
  }
  assert.deepEqual(
    (await check({ first: [{ error: {} }, { error: {} }] })).map((item) => item.body.call),
    ['first', 'second'],
  );
});

test('the second attempt fills in what the first left out', async () => {
  const first = [answer([{ id: 1, text: 'Zdravo.' }]), FIRST[1]];
  const again = [
    answer([
      { id: 1, text: 'Other wording.' },
      { id: 2, text: 'Kuda?' },
    ]),
  ];
  const [out] = await check({ first, again });
  assert.equal(out.state, 'done');
  // A line that was already there keeps its first translation.
  assert.match(out.srt, /\nZdravo\.\n/);
  assert.match(out.srt, /\nKuda\?\n/);
});

test('lines still missing after the second attempt fail the translation', async () => {
  const first = [answer([{ id: 1, text: 'Zdravo.' }]), FIRST[1]];
  assert.deepEqual(await check({ first, again: [answer([{ id: 1, text: 'Zdravo.' }])] }), [
    {
      state: 'failed',
      text: 'AI-powered translation failed for Saltmarsh (2021): the model did not return every line.',
    },
  ]);
  assert.deepEqual(await check({ first, again: [{ error: { message: 'timeout' } }] }), [
    { state: 'failed', text: 'AI-powered translation failed for Saltmarsh (2021): could not reach the model.' },
  ]);
});

// --- Check it was saved -----------------------------------------------------

const saved = (answered, runIndex = 0) =>
  runNode('subtitles/check-it-was-saved.js', {
    input: [answered],
    runIndex,
    nodes: { 'Read the message': [MESSAGE], 'Decide what to do': [DECIDED] },
  }).then((items) => items[0]);

test('the chat is told once Bazarr lists a subtitle file in the new language', async () => {
  assert.deepEqual(await saved({ data: [{ subtitles: [sub('en'), sub('SR')] }] }, 3), {
    state: 'saved',
    text: 'AI-translated Serbian subtitles added for Saltmarsh (2021).',
  });
});

test('until then Bazarr is asked again', async () => {
  const notYet = [
    { data: [{ subtitles: [sub('en')] }] },
    // Inside the video file, or forced: not the file that was handed over.
    { data: [{ subtitles: [sub('sr', { path: null })] }] },
    { data: [{ subtitles: [sub('sr', { forced: true })] }] },
    { data: [] },
    { error: { message: 'ECONNREFUSED' } },
  ];
  for (const answered of notYet) {
    assert.deepEqual(await saved(answered, 0), { state: 'wait' });
    assert.deepEqual(await saved(answered, 18), { state: 'wait' });
  }
});

test('after ten minutes it is given up, with the reason', async () => {
  assert.deepEqual(await saved({ data: [{ subtitles: [sub('en')] }] }, 19), {
    state: 'failed',
    text: "AI-powered translation failed for Saltmarsh (2021): Bazarr did not save the file. Look at Bazarr's log.",
  });
  assert.deepEqual(await saved({ error: { message: 'ECONNREFUSED' } }, 19), {
    state: 'failed',
    text: 'AI-powered translation failed for Saltmarsh (2021): could not reach Bazarr.',
  });
});

// --- Only if it was requested -----------------------------------------------

const requested = (who, only_requested, translate = who.map(() => null), on_command = false) =>
  runNode('subtitles/only-if-it-was-requested.js', {
    input: translate.map((choice) => ({ translate: choice })),
    nodes: {
      Settings: [{ ...SETTINGS, only_requested }],
      'Read the message': [{ on_command }],
      'Who asked?': who.map((chats) => (chats === undefined ? {} : { who: chats })),
    },
  });

test('a translation on command goes on, whatever was requested before', async () => {
  assert.deepEqual(await requested([[]], 'true', ['off'], true), [{ who: [] }]);
});

test('after a translation on command, the message goes back to the command and to no chat', async () => {
  const out = await runNode('subtitles/choose-the-chats.js', {
    input: [{ state: 'saved', text: 'Added.' }],
    nodes: { Settings: [SETTINGS], 'Read the message': [{ on_command: true }], 'Who asked?': [{ who: ['555'] }] },
  });
  assert.deepEqual(out, [{ state: 'saved', text: 'Added.' }]);
});

test('a request that declined the translation ends the run, whatever the setting', async () => {
  assert.deepEqual(await requested([['555']], undefined, ['off']), []);
  assert.deepEqual(await requested([[]], 'false', ['off']), []);
});

test('a request that asked for the translation goes on, with what was read', async () => {
  assert.deepEqual(await requested([['555']], undefined, ['asked']), [{ who: ['555'] }]);
  assert.deepEqual(await requested([['mcp']], 'true', ['asked']), [{ who: ['mcp'] }]);
});

test('for an episode, a choice noted for the episode itself wins over the season', async () => {
  // The keys come in this order: the season's, then the episode's.
  assert.deepEqual(await requested([['555'], ['555']], undefined, ['asked', 'off']), []);
  assert.deepEqual(await requested([['555'], ['555']], undefined, ['off', 'asked']), [
    { who: ['555'] },
    { who: ['555'] },
  ]);
  // Nothing noted for the episode: the season decides.
  assert.deepEqual(await requested([['555'], []], undefined, ['off', null]), []);
  assert.deepEqual(await requested([['555'], []], undefined, ['asked', null]), [{ who: ['555'] }, { who: [] }]);
  // A request for the episode that said nothing leaves it to the season.
  assert.deepEqual(await requested([['555'], ['555']], undefined, ['asked', 'default']), [
    { who: ['555'] },
    { who: ['555'] },
  ]);
  assert.deepEqual(await requested([['555'], ['555']], undefined, ['off', 'default']), []);
});

test('a request that did not ask for the translation ends the run', async () => {
  assert.deepEqual(await requested([['555']]), []);
  assert.deepEqual(await requested([['555']], 'true', ['default']), []);
  assert.deepEqual(await requested([[], ['555', '777']], undefined, [null, 'default']), []);
});

test('an "on" noted by an older version does not count as asked for', async () => {
  assert.deepEqual(await requested([['555']], undefined, ['on']), []);
  assert.deepEqual(await requested([['555'], ['555']], undefined, ['off', 'on']), []);
  assert.deepEqual(await requested([['555']], 'false', ['on']), [{ who: ['555'] }]);
});

test('one that nobody asked for ends the run', async () => {
  for (const who of [[[]], [[], []], [undefined], [null], ['no list']]) assert.deepEqual(await requested(who), []);
  // Anything but a clear "off" leaves the check on.
  for (const setting of ['true', '', 'yes', 'TRUE', null]) assert.deepEqual(await requested([[]], setting), []);
});

test('with the setting off, every subtitle goes on', async () => {
  for (const setting of ['false', ' FALSE ', '0', 'no', 'off']) {
    assert.deepEqual(await requested([[]], setting), [{ who: [] }]);
    assert.deepEqual(await requested([undefined], setting), [{}]);
    assert.deepEqual(await requested([['555']], setting, ['default']), [{ who: ['555'] }]);
  }
});

// --- Check it is still needed -----------------------------------------------

const stillNeeded = (answered) =>
  runNode('subtitles/check-it-is-still-needed.js', {
    input: [answered],
    nodes: {
      'Read the message': [MESSAGE],
      'Decide what to do': [DECIDED],
      'Check the translation': [{ state: 'done', srt: 'the file' }],
    },
  }).then((items) => items[0]);

test('with still only English there, the translation goes to Bazarr', async () => {
  assert.deepEqual(await stillNeeded({ data: [{ subtitles: [sub('en')] }] }), { needed: true, srt: 'the file' });
  // A forced subtitle and other languages change nothing.
  const subtitles = [sub('en'), sub('sr', { forced: true }), sub('fr')];
  assert.deepEqual(await stillNeeded({ data: [{ subtitles }] }), { needed: true, srt: 'the file' });
  assert.deepEqual(await stillNeeded({ data: [{}] }), { needed: true, srt: 'the file' });
  assert.deepEqual(await stillNeeded({ data: [] }), { needed: true, srt: 'the file' });
});

test('a wanted language that arrived while the model worked drops the translation', async () => {
  // The language translated to, or another one that makes it unnecessary.
  for (const code2 of ['sr', 'SR', 'hr', 'bs']) {
    assert.deepEqual(await stillNeeded({ data: [{ subtitles: [sub('en'), sub(code2)] }] }), {
      needed: false,
      text: 'A subtitle for Saltmarsh (2021) was found in the meantime. The AI translation was not saved.',
    });
  }
});

test('a run that translates nothing still ends with its message', () => {
  // A workflow that is called gives back what its last step gave. On command
  // that must be the message, also when there is nothing to translate: the
  // check runs before the chats are chosen, and not beside it.
  const workflow = require('../workflows/subtitles.json');
  const targets = (name, output) => workflow.connections[name].main[output].map((to) => to.node);
  const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
  assert.deepEqual(targets('Only if it was requested', 0), ['Translate?']);
  assert.deepEqual(targets('Translate?', 0), ['Choose the chats', 'Split into calls']);
  assert.deepEqual(targets('Translate?', 1), ['Choose the chats']);
  // n8n runs the upper branch first: the chat hears of the start before the
  // translation is asked for.
  assert.ok(node('Choose the chats').position[1] < node('Split into calls').position[1]);
  assert.deepEqual(targets('Choose the chats', 0), ['On command?']);
  assert.deepEqual(targets('On command?', 0), ['Answer the command']);
});
