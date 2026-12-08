'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const ID = 'd6d781dabc35d2d061b01ded9dd23ef3f1851280';
const KEY = `couchcall:dl:${ID}`;
const TEXT = 'Downloading Casino Royale (2006): Casino.Royale.2006.1080p.BluRay (2.8 GB)';

// --- Note the download (events workflow) ------------------------------------

const sent = (chat, message) => ({ ok: true, result: { message_id: message, chat: { id: chat } } });

const noteDownload = ({ body = { downloadId: ID.toUpperCase() }, kind = 'grab', input = [sent(555, 42)] } = {}) =>
  runNode('events/note-the-download.js', {
    input,
    nodes: {
      'Event from Radarr or Sonarr': [{ body }],
      'Read the event': [{ kind, text: TEXT }],
    },
  });

test('a download the chat was told about is noted with the message to update', async () => {
  const [out] = await noteDownload({ input: [sent(555, 42), sent(-1001, 7)] });
  assert.equal(out.key, KEY);
  assert.deepEqual(JSON.parse(out.value), {
    id: ID,
    text: TEXT,
    messages: [
      { chat_id: 555, message_id: 42 },
      { chat_id: -1001, message_id: 7 },
    ],
    shown: '',
    stalled_since: null,
    stalled_told: false,
  });
});

test('nothing is noted for other events, or without a download or a message to follow', async () => {
  for (const kind of ['import', 'failed', 'test']) assert.deepEqual(await noteDownload({ kind }), []);
  for (const body of [{}, { downloadId: '  ' }, null]) assert.deepEqual(await noteDownload({ body }), []);
  for (const input of [[], [{}], [{ ok: false }], [{ result: { message_id: 'x', chat: { id: 5 } } }]]) {
    assert.deepEqual(await noteDownload({ input }), []);
  }
});

// --- Close the progress (events workflow) -----------------------------------

const NOTE = {
  id: ID,
  text: TEXT,
  messages: [
    { chat_id: 555, message_id: 42 },
    { chat_id: -1001, message_id: 7 },
  ],
  shown: '',
  stalled_since: null,
  stalled_told: false,
};
const stored = (changes = {}) => JSON.stringify({ ...NOTE, ...changes });

const close = (note) => runNode('events/close-the-progress.js', { input: [{ note }] });

test('after the import each message says that the download is done', async () => {
  const text = 'Downloaded Casino Royale (2006): Casino.Royale.2006.1080p.BluRay (2.8 GB)';
  assert.deepEqual(await close(stored()), [
    { chat_id: 555, message_id: 42, text },
    { chat_id: -1001, message_id: 7, text },
  ]);
});

test('a download that was not followed changes nothing', async () => {
  for (const note of [null, undefined, '', 'not json', '{}', '{"text":"x"}', '[1]']) {
    assert.deepEqual(await close(note), []);
  }
});

// --- Only when it is on -----------------------------------------------------

const on = (progress) =>
  runNode('progress/only-when-it-is-on.js', { input: [{ progress, radarr_url: 'http://radarr:7878' }] });

test('the workflow goes on unless progress is turned off', async () => {
  for (const progress of ['true', '', undefined, null, 'yes']) {
    assert.deepEqual(await on(progress), [{ progress, radarr_url: 'http://radarr:7878' }]);
  }
  for (const progress of ['false', ' FALSE ', '0', 'no', 'off']) assert.deepEqual(await on(progress), []);
});

// --- List the downloads -----------------------------------------------------

// A record as Radarr 7 returns it for a download that has just started.
const RECORD = {
  movieId: 161,
  size: 2960282445,
  title: 'Casino.Royale.2006.PROPER.1080p.BluRay.H264.AAC-LAMA[TGx]',
  status: 'downloading',
  trackedDownloadStatus: 'ok',
  trackedDownloadState: 'downloading',
  statusMessages: [],
  downloadId: ID.toUpperCase(),
  sizeleft: 2959807309,
  timeleft: '161.09:35:10',
  id: 427364430,
};

// A queue is given as its records, as one answer, or as { pages: [...] } for
// a queue that was read in several pages.
const pagesOf = (queue) =>
  Array.isArray(queue) ? [{ records: queue }] : Array.isArray(queue?.pages) ? queue.pages : [queue];

const list = (radarr = [RECORD], sonarr = []) =>
  runNode('progress/list-the-downloads.js', {
    nodes: {
      'Get the Radarr queue': pagesOf(radarr),
      'Get the Sonarr queue': pagesOf(sonarr),
    },
  });

test('a download is listed with how far it is and how long it will take', async () => {
  assert.deepEqual(await list(), [
    { key: KEY, id: ID, percent: 0, seconds_left: 161 * 86400 + 9 * 3600 + 35 * 60 + 10, state: 'downloading' },
  ]);
  const [half] = await list([{ ...RECORD, sizeleft: 1480141223, timeleft: '00:12:30' }]);
  assert.deepEqual([half.percent, half.seconds_left], [49, 750]);
  const [done] = await list([{ ...RECORD, sizeleft: 0, timeleft: '00:00:00' }]);
  assert.deepEqual([done.percent, done.seconds_left], [100, 0]);
});

test('numbers that cannot be used are left out, not guessed', async () => {
  for (const change of [{ size: 0 }, { size: undefined }, { sizeleft: 'x' }]) {
    assert.equal((await list([{ ...RECORD, ...change }]))[0].percent, null);
  }
  for (const timeleft of [undefined, null, '', 'soon']) {
    assert.equal((await list([{ ...RECORD, timeleft }]))[0].seconds_left, null);
  }
  // More left than the size, as a client can report for a moment.
  assert.equal((await list([{ ...RECORD, sizeleft: RECORD.size * 2 }]))[0].percent, 0);
});

test('the state says what the download is doing', async () => {
  const state = async (change) => (await list([{ ...RECORD, ...change }]))[0].state;
  assert.equal(await state({ status: 'completed', trackedDownloadState: 'importPending' }), 'importing');
  assert.equal(await state({ trackedDownloadState: 'importing' }), 'importing');
  // An import that waits for a decision is not shown as going on.
  assert.equal(await state({ status: 'completed', trackedDownloadState: 'importBlocked' }), 'blocked');
  assert.equal(await state({ trackedDownloadState: 'ImportBlocked' }), 'blocked');
  assert.equal(await state({ status: 'failed' }), 'failed');
  assert.equal(await state({ trackedDownloadState: 'failedPending' }), 'failed');
  assert.equal(await state({ status: 'paused' }), 'paused');
  assert.equal(await state({ status: 'queued' }), 'waiting');
  assert.equal(await state({ status: 'delay' }), 'waiting');
  assert.equal(
    await state({ status: 'warning', errorMessage: 'The download is stalled with no connections' }),
    'stalled',
  );
  assert.equal(
    await state({ status: 'warning', statusMessages: [{ title: 'x', messages: ['Download is Stalled'] }] }),
    'stalled',
  );
  assert.equal(await state({ status: 'warning', statusMessages: [null, { title: 'Something else' }] }), 'downloading');
});

test('a season pack is one download, and both queues are read', async () => {
  const pack = (episodeId) => ({ ...RECORD, downloadId: 'ABC', episodeId, sizeleft: RECORD.size / 2 });
  const out = await list([RECORD], [pack(1), pack(2), pack(3)]);
  assert.deepEqual(
    out.map((item) => [item.id, item.percent]),
    [
      [ID, 0],
      ['abc', 50],
    ],
  );
});

test('a queue that arrives in several pages is read whole', async () => {
  const record = (downloadId) => ({ ...RECORD, downloadId });
  const radarr = { pages: [{ records: [record('a'), record('b')] }, { records: [record('c')] }, { records: [] }] };
  // A season pack whose episodes are spread over two pages is still one download.
  const sonarr = { pages: [{ records: [record('d'), record('pack')] }, { records: [record('pack'), record('e')] }] };
  assert.deepEqual(
    (await list(radarr, sonarr)).map((item) => item.id),
    ['a', 'b', 'c', 'd', 'pack', 'e'],
  );
  // A page that failed does not hide the ones that were read.
  assert.equal((await list({ pages: [{ records: [record('a')] }, { error: {} }] }, [])).length, 1);
});

test('an empty queue, or one that could not be read, lists nothing', async () => {
  assert.deepEqual(await list([], []), []);
  assert.deepEqual(await list({ error: { message: 'ECONNREFUSED' } }, {}), []);
  assert.deepEqual(await list([{ ...RECORD, downloadId: undefined }, { ...RECORD, downloadId: ' ' }, null]), []);
  // One queue failing does not hide the other.
  assert.equal((await list({ error: {} }, [RECORD])).length, 1);
});

// --- Write the updates ------------------------------------------------------

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const DOWNLOAD = { key: KEY, id: ID, percent: 43, seconds_left: 700, state: 'downloading' };

const write = ({ notes = [stored()], downloads = [DOWNLOAD], stalled_minutes = 15, now = NOW } = {}) =>
  runNode('progress/write-the-updates.js', {
    input: notes.map((note) => ({ note })),
    nodes: { Settings: [{ stalled_minutes, now }], 'List the downloads': downloads },
  });

const shown = `${TEXT}\n43%, about 12 min left`;

test('the message of a followed download gets a line with percent and time left', async () => {
  const out = await write();
  assert.deepEqual(out.slice(0, 2), [
    { type: 'edit', chat_id: 555, message_id: 42, text: shown },
    { type: 'edit', chat_id: -1001, message_id: 7, text: shown },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[2].type, 'note');
  assert.equal(out[2].key, KEY);
  assert.deepEqual(JSON.parse(out[2].value), { ...NOTE, shown });
});

test('nothing is changed when the message already says it', async () => {
  assert.deepEqual(await write({ notes: [stored({ shown })] }), []);
});

test('a download that was not noted, or a note without its download, is left alone', async () => {
  assert.deepEqual(await write({ notes: [null, undefined, 'not json', '{}', '[1]'] }), []);
  assert.deepEqual(await write({ downloads: [{ ...DOWNLOAD, id: 'another' }] }), []);
  assert.deepEqual(await write({ notes: [stored({ messages: 'x' })] }), []);
  assert.deepEqual(await write({ notes: [] }), []);
});

test('the line fits what the download is doing', async () => {
  const line = async (change) => (await write({ downloads: [{ ...DOWNLOAD, ...change }] }))[0].text.split('\n')[1];
  assert.equal(await line({ seconds_left: 30 }), '43%, less than a minute left');
  assert.equal(await line({ seconds_left: 60 }), '43%, about 1 min left');
  assert.equal(await line({ seconds_left: 3600 }), '43%, about 1 h left');
  assert.equal(await line({ seconds_left: 7500 }), '43%, about 2 h 5 min left');
  // A time of more than a day is what a download says before it has any speed.
  assert.equal(await line({ percent: 0, seconds_left: 161 * 86400 }), '0%');
  assert.equal(await line({ seconds_left: null }), '43%');
  assert.equal(await line({ percent: null, seconds_left: 700 }), 'about 12 min left');
  assert.equal(await line({ percent: null, seconds_left: null }), 'Starting');
  assert.equal(await line({ state: 'paused' }), '43%, paused');
  assert.equal(await line({ state: 'stalled' }), '43%, stalled');
  assert.equal(await line({ state: 'stalled', percent: null }), 'stalled');
  assert.equal(await line({ state: 'waiting' }), 'Waiting to start');
  assert.equal(await line({ state: 'failed' }), 'Stopped with an error');
  assert.equal(await line({ state: 'importing', percent: 100 }), 'Downloaded, importing into the library');
  assert.equal(
    await line({ state: 'blocked', percent: 100 }),
    'Downloaded, but the import needs your help: look at Activity > Queue',
  );
});

const STALLED = { ...DOWNLOAD, state: 'stalled' };
const stalledShown = `${TEXT}\n43%, stalled`;

test('a stalled download is remembered from when it was first seen stalled', async () => {
  const out = await write({ downloads: [STALLED] });
  assert.deepEqual(
    out.map((item) => item.type),
    ['edit', 'edit', 'note'],
  );
  assert.deepEqual(JSON.parse(out[2].value), { ...NOTE, shown: stalledShown, stalled_since: NOW });
});

test('it is reported once it has stayed stalled, and only once', async () => {
  const since = NOW - 15 * MINUTE;
  const waiting = stored({ shown: stalledShown, stalled_since: NOW - 14 * MINUTE });
  assert.deepEqual(await write({ notes: [waiting], downloads: [STALLED] }), []);

  const out = await write({ notes: [stored({ shown: stalledShown, stalled_since: since })], downloads: [STALLED] });
  const text = 'Download stalled for 15 minutes: Casino Royale (2006): Casino.Royale.2006.1080p.BluRay (2.8 GB)';
  assert.deepEqual(out.slice(0, 2), [
    { type: 'tell', chat_id: 555, text },
    { type: 'tell', chat_id: -1001, text },
  ]);
  assert.equal(JSON.parse(out[2].value).stalled_told, true);

  const told = stored({ shown: stalledShown, stalled_since: since, stalled_told: true });
  assert.deepEqual(await write({ notes: [told], downloads: [STALLED], now: NOW + 60 * MINUTE }), []);
});

test('a download that moves again is no longer counted as stalled', async () => {
  const out = await write({ notes: [stored({ shown: stalledShown, stalled_since: NOW - 5 * MINUTE })] });
  const note = JSON.parse(out[out.length - 1].value);
  assert.equal(note.stalled_since, null);
  assert.equal(note.shown, shown);
  // Stalled again later: the count starts anew, and a report already made is not repeated.
  const again = await write({
    notes: [stored({ shown, stalled_since: null, stalled_told: true })],
    downloads: [STALLED],
    now: NOW + 30 * MINUTE,
  });
  assert.deepEqual(
    again.map((item) => item.type),
    ['edit', 'edit', 'note'],
  );
  assert.equal(JSON.parse(again[2].value).stalled_since, NOW + 30 * MINUTE);
});

test('with the stalled message turned off, the line still says stalled', async () => {
  for (const stalled_minutes of [0, NaN, -5]) {
    const old = stored({ shown: stalledShown, stalled_since: NOW - 600 * MINUTE });
    assert.deepEqual(await write({ notes: [old], downloads: [STALLED], stalled_minutes }), []);
  }
});

test('several downloads are each matched to their own note', async () => {
  const other = {
    ...NOTE,
    id: 'abc',
    text: 'Downloading Severance (2022) S02E03',
    messages: [{ chat_id: 9, message_id: 1 }],
  };
  const out = await write({
    // The notes arrive in another order than the downloads, with one missing in between.
    notes: [JSON.stringify(other), null, stored()],
    downloads: [DOWNLOAD, { ...DOWNLOAD, id: 'abc', key: 'couchcall:dl:abc', percent: 80, seconds_left: 120 }],
  });
  assert.deepEqual(
    out.filter((item) => item.type === 'edit').map((item) => [item.chat_id, item.text.split('\n')[1]]),
    [
      [9, '80%, about 2 min left'],
      [555, '43%, about 12 min left'],
      [-1001, '43%, about 12 min left'],
    ],
  );
  assert.deepEqual(
    out.filter((item) => item.type === 'note').map((item) => item.key),
    ['couchcall:dl:abc', KEY],
  );
});

// --- Settle the note (events workflow) --------------------------------------

const edited = (chat, message) => ({ ok: true, result: { message_id: message, chat: { id: chat } } });

const settle = (answers) =>
  runNode('events/settle-the-note.js', {
    input: answers,
    nodes: { 'Get the note of the download': [{ note: stored({ shown: 'x' }) }] },
  }).then((items) => items[0]);

test('the note is removed once every message was marked as downloaded', async () => {
  assert.deepEqual(await settle([edited(555, 42), edited(-1001, 7)]), { forget: true });
});

test('a message that could not be changed keeps the note, with that message only', async () => {
  const failures = [{ error: { message: 'ETIMEDOUT' } }, { ok: false }, {}, edited(555, 99), edited(1, 7)];
  for (const failed of failures) {
    const out = await settle([edited(555, 42), failed]);
    assert.equal(out.forget, false);
    assert.equal(out.key, KEY);
    assert.deepEqual(JSON.parse(out.value), { ...NOTE, shown: 'x', messages: [{ chat_id: -1001, message_id: 7 }] });
  }
  // Nothing worked: everything stays.
  assert.deepEqual(JSON.parse((await settle([{ error: {} }, { error: {} }])).value).messages, NOTE.messages);
});
