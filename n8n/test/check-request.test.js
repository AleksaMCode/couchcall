'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const FILE = 'request/check-request.js';

// The node receives the model's reply as OpenRouter returns it.
const check = async (content) => {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  const [out] = await runNode(FILE, { input: [{ choices: [{ message: { content: text } }] }] });
  return out;
};
const tv = (extra) => ({ intent: 'download', media_type: 'tv', title: 'Lantern Keeper', ...extra });
const film = (extra) => ({ intent: 'download', media_type: 'movie', title: 'Saltmarsh', ...extra });

test('a film request is accepted with defaults', async () => {
  const out = await check(film({ year: 2021 }));
  assert.deepEqual(out, {
    ok: true,
    request: {
      media_type: 'movie',
      title: 'Saltmarsh',
      year: 2021,
      season: null,
      episode: null,
      resolution: '1080p',
      language: 'en',
      subtitles: null,
      translate: null,
    },
  });
});

test('subtitles and translation: true or false when stated, otherwise null', async () => {
  const flags = async (extra) => {
    const { subtitles, translate } = (await check(film(extra))).request;
    return { subtitles, translate };
  };
  assert.deepEqual(await flags({ subtitles: true, translate: false }), { subtitles: true, translate: false });
  assert.deepEqual(await flags({ subtitles: null, translate: true }), { subtitles: null, translate: true });
  // Anything but a boolean counts as not stated.
  assert.deepEqual(await flags({ subtitles: 'no', translate: 0 }), { subtitles: null, translate: null });
  assert.deepEqual(await flags({}), { subtitles: null, translate: null });
});

test('without subtitles nothing is said about the translation', async () => {
  // Not false: a declined translation is noted, and inherited by later requests.
  for (const translate of [true, null, false]) {
    const { request } = await check(film({ subtitles: false, translate }));
    assert.equal(request.subtitles, false);
    assert.equal(request.translate, null);
  }
});

test('resolution and language are kept when stated', async () => {
  const out = await check(film({ resolution: '2160p', language: 'sr' }));
  assert.equal(out.request.resolution, '2160p');
  assert.equal(out.request.language, 'sr');
});

test('an answer wrapped in a Markdown code block is read', async () => {
  const out = await check('```json\n' + JSON.stringify(film({})) + '\n```');
  assert.equal(out.ok, true);
});

test('an answer that is not JSON gets the "could not understand" reply', async () => {
  for (const content of ['not json', '[]', 'null']) {
    const out = await check(content);
    assert.equal(out.ok, false);
    assert.match(out.reply, /couldn't understand/);
  }
});

test('"not a request" and "unsupported" use the model\'s reason', async () => {
  assert.deepEqual(await check({ intent: 'not_a_request', reason: 'That is a thank-you.' }), {
    ok: false,
    reply: 'That is a thank-you.',
  });
  assert.deepEqual(await check({ intent: 'unsupported', reason: 'One title at a time.' }), {
    ok: false,
    reply: 'One title at a time.',
  });
  assert.match((await check({ intent: 'not_a_request' })).reply, /doesn't look like a download request/);
});

test('a request without a title or a known media type is refused', async () => {
  assert.equal((await check({ intent: 'download', media_type: 'movie', title: ' ' })).ok, false);
  assert.equal((await check({ intent: 'download', media_type: 'book', title: 'Saltmarsh' })).ok, false);
});

test('a TV request needs a season', async () => {
  for (const answer of [tv({ season: null }), tv({})]) {
    const out = await check(answer);
    assert.equal(out.ok, false);
    assert.match(out.reply, /TV requests need a season/);
  }
});

test('a TV request for a season has no episode', async () => {
  for (const answer of [tv({ season: 1, episode: null }), tv({ season: 1 }), tv({ season: 0 })]) {
    const out = await check(answer);
    assert.equal(out.ok, true);
    assert.equal(out.request.episode, null);
  }
});

test('a TV request for an episode keeps the episode', async () => {
  assert.equal((await check(tv({ season: 2, episode: 3 }))).request.episode, 3);
  assert.equal((await check(tv({ season: 1, episode: 10000 }))).request.episode, 10000);
});

test('an episode number out of range is refused, not read as the whole season', async () => {
  for (const episode of [10001, 0, -3, 2.5, 'three', {}]) {
    const out = await check(tv({ season: 1, episode }));
    assert.equal(out.ok, false, `episode ${JSON.stringify(episode)}`);
    assert.match(out.reply, /is not a valid episode number/);
  }
  assert.equal(
    (await check(tv({ season: 1, episode: 10001 }))).reply,
    'Episode 10001 is not a valid episode number. Use a number from 1 to 10000.',
  );
});

test('a season number out of range is refused with its own reply', async () => {
  for (const season of [1001, -1]) {
    const out = await check(tv({ season }));
    assert.equal(out.ok, false);
    assert.match(out.reply, /is not a valid season number/);
  }
});

test('a year out of range is refused, not read as no year', async () => {
  for (const year of [2200, 1500, 0, '1927', {}]) {
    for (const request of [film({ year }), tv({ season: 1, year })]) {
      const out = await check(request);
      assert.equal(out.ok, false, `year ${JSON.stringify(year)}`);
      assert.match(out.reply, /is not a valid year\. Use a year from 1880 to 2100\.$/);
    }
  }
  assert.equal((await check(film({ year: null }))).request.year, null);
});

test('season and episode values are ignored for a film', async () => {
  const out = await check(film({ season: 5000, episode: 0 }));
  assert.equal(out.ok, true);
  assert.equal(out.request.season, null);
  assert.equal(out.request.episode, null);
});
