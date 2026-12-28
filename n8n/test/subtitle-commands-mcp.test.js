'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const workflow = require('../workflows/subtitle-commands.json');

// The MCP server has no chat. A command of it comes through a webhook of its
// own, skips the model, and is answered at once. What the chat would be told
// is noted in Valkey under the id of the job, and read through another
// webhook. Nothing of it may reach Telegram.

const run = (name, options) => runNode(`subtitle-commands/${name}.js`, options);
const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
const targets = (name, output = 0) => (workflow.connections[name]?.main[output] ?? []).map((to) => to.node);

const SETTINGS = {
  command: 'translate',
  translate_from: 'en',
  translate_to: 'fr',
  bazarr_url: 'http://bazarr:6767/',
  transcriber_url: 'http://transcriber:8080',
  source: 'mcp',
  job: 'a1b2c3d4',
  started_at: '2026-12-28T10:00:00.000Z',
};

// --- The fields --------------------------------------------------------------

// What "Check the answer" makes of the fields the MCP server sent.
const check = async (title, settings = {}) => {
  const answer = await run('read-the-fields', {
    nodes: { 'Command from MCP': [{ body: { command: 'translate', job: 'a1b2c3d4', title } }] },
  });
  const [out] = await run('check-the-answer', { input: answer, nodes: { Settings: [{ ...SETTINGS, ...settings }] } });
  return out;
};

test('the fields of a command are checked like the answer of the model', async () => {
  assert.deepEqual(
    await check({ title: ' Lantern Keeper ', media_type: 'tv', season: 2, episode: 3, language: 'DE' }),
    {
      ok: true,
      request: {
        command: 'translate',
        titles: ['Lantern Keeper'],
        media: 'tv',
        year: null,
        season: 2,
        episode: 3,
        from: 'de',
        to: 'fr',
        language: null,
      },
    },
  );
  const spoken = await check({ title: 'Metropolis', year: 1927, language: 'de' }, { command: 'transcribe' });
  assert.deepEqual([spoken.request.media, spoken.request.year, spoken.request.language], [null, 1927, 'de']);
});

test('the rules of a command apply to the fields as well', async () => {
  for (const [title, reply] of [
    [{ title: 'Lantern Keeper', episode: 3 }, /Say which season the episode is in/],
    [{ title: 'Lantern Keeper', season: -1 }, /not a valid season number/],
    [{ title: '  ' }, /couldn't tell which title you mean/],
    [{}, /couldn't tell which title you mean/],
    [null, /couldn't tell which title you mean/],
    ['Metropolis', /couldn't tell which title you mean/],
  ]) {
    const out = await check(title);
    assert.equal(out.ok, false, JSON.stringify(title));
    assert.match(out.reply, reply, JSON.stringify(title));
  }
  assert.match((await check({ title: 'Metropolis' }, { translate_to: '' })).reply, /Translation is turned off/);
});

// --- The notes of a job -----------------------------------------------------------

const FOUND = { ok: true, media: 'tv', name: 'Lantern Keeper (2022) season 2', episode: null };
const ITEMS = ['S02E01', 'S02E02', 'S02E03'].map((short) => ({ short, text: 'Starting the translation.' }));

// What a step notes: the key, and the job as it is kept.
const note = async (name, { input = [{}], nodes = {}, runIndex } = {}) => {
  const [out] = await run(name, {
    input,
    runIndex,
    nodes: {
      Settings: [SETTINGS],
      'Command from MCP': [{ body: { title: { title: 'lantern keeper' } } }],
      'Find the title': [FOUND],
      'Leave out what is running': ITEMS,
      ...nodes,
    },
  });
  const job = JSON.parse(out.value);
  assert.match(job.updated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  return { key: out.key, job: { ...job, updated_at: undefined } };
};
const JOB = {
  id: 'a1b2c3d4',
  command: 'translate',
  title: 'Lantern Keeper (2022) season 2',
  progress: null,
  started_at: '2026-12-28T10:00:00.000Z',
  updated_at: undefined,
};

test('a command that starts nothing notes why, under the title that was asked for', async () => {
  const input = [{ ok: false, reply: 'I couldn\'t find "lantern keeper" in the library.' }];
  for (const nodes of [{ 'Find the title': [input[0]] }, { 'Find the title': undefined }]) {
    assert.deepEqual(await note('note-that-nothing-started', { input, nodes }), {
      key: 'couchcall:job:a1b2c3d4',
      job: { ...JOB, title: 'lantern keeper', state: 'not_started', text: input[0].reply },
    });
  }
  // What stopped it came after the title was found.
  const later = await note('note-that-nothing-started', { input: [{ reply: 'Nothing to translate.' }] });
  assert.equal(later.job.title, 'Lantern Keeper (2022) season 2');
});

test('the start, the progress and the outcome are noted under the same key', async () => {
  const running = { ...JOB, state: 'running', text: 'Starting the translation.' };
  assert.deepEqual(await note('note-that-it-started'), { key: 'couchcall:job:a1b2c3d4', job: running });
  assert.deepEqual((await note('note-how-far-it-is', { input: [{ asked: '43%, about 12 min left' }] })).job, {
    ...running,
    progress: '43%, about 12 min left',
  });
  assert.deepEqual((await note('note-how-far-it-is', { input: [{ asked: null }] })).job, running);
  assert.deepEqual((await note('note-how-it-went', { input: [{ text: 'Added: all 3 episodes.' }] })).job, {
    ...JOB,
    state: 'done',
    text: 'Added: all 3 episodes.',
  });
});

test('a season says how many episodes are done before each translation', async () => {
  const episode = (runIndex, items = ITEMS) =>
    note('note-the-episode', {
      runIndex,
      nodes: { 'Leave out what is running': items, 'One at a time': [items[runIndex]] },
    }).then(({ job }) => job.progress);
  assert.equal(await episode(0), '0 of 3 episodes done, now S02E01');
  assert.equal(await episode(2), '2 of 3 episodes done, now S02E03');
  // One film or episode has nothing to count.
  assert.equal(await episode(0, [ITEMS[0]]), null);
});

test('the transcription notes its progress for MCP without a message to rewrite', async () => {
  const far = async (body, { runIndex = 3, shown = null, asked, saved = { key: 'k', value: 'v' } } = {}) => {
    const [out] = await run('check-the-transcription', {
      input: [{ statusCode: 200, body }],
      runIndex,
      nodes: {
        Settings: [{ ...SETTINGS, command: 'transcribe' }],
        'Find the title': [{ ok: true, media: 'movie', name: 'Metropolis (1927)' }],
        'Leave out what is running': [{ media: 'movie', id: 1, series_id: null, text: 'Making subtitles.' }],
        'Wait for the transcription': [{ state: 'wait', misses: 0, shown, asked, edit: asked !== undefined }],
        // What Valkey answered to the last note: the note itself, or an error.
        ...(asked === undefined || saved === null ? {} : { 'Save the progress': [saved] }),
      },
    });
    return out;
  };
  const first = await far({ state: 'running', percent: 43, seconds_left: 700 });
  assert.deepEqual(
    [first.state, first.edit, first.asked, first.message_id],
    ['wait', true, '43%, about 12 min left', null],
  );
  // The line that was noted is not noted again.
  const same = await far({ state: 'running', percent: 43, seconds_left: 700 }, { asked: '43%, about 12 min left' });
  assert.deepEqual([same.edit, same.shown], [false, '43%, about 12 min left']);
  // A line Valkey did not save is noted again, also when it is the same one.
  const line = '43%, about 12 min left';
  for (const saved of [{ error: 'connect ECONNREFUSED' }, null]) {
    const again = await far({ state: 'running', percent: 43, seconds_left: 700 }, { asked: line, saved });
    assert.deepEqual([again.edit, again.shown, again.asked], [true, null, line]);
  }
  // The one saved before it stays the one that is shown.
  const kept = await far(
    { state: 'running', percent: 50, seconds_left: 600 },
    { shown: line, asked: '47%, about 11 min left', saved: { error: 'timeout' } },
  );
  assert.deepEqual([kept.edit, kept.shown, kept.asked], [true, line, '50%, about 10 min left']);
  // The end is noted by the step after it, so no line is taken away here.
  const done = await far({ state: 'done', language: 'de' }, { shown: '99%' });
  assert.deepEqual([done.state, done.edit, done.saved], ['done', false, true]);
});

// --- The list of jobs --------------------------------------------------------------

const list = async (read, id) => {
  const [out] = await run('list-the-jobs', {
    input: read === undefined ? [] : [read],
    nodes: { 'Jobs from MCP': [{ body: id === undefined ? {} : { id } }] },
  });
  return out;
};
const kept = (id, started_at) => JSON.stringify({ id, command: 'subtitles', state: 'done', started_at });

test('the jobs are listed with the newest first, or the one that was asked for', async () => {
  const read = {
    'couchcall:job:old': kept('old', '2026-12-28T08:00:00.000Z'),
    'couchcall:job:new': kept('new', '2026-12-28T10:00:00.000Z'),
    'couchcall:job:broken': '{"id":',
    'couchcall:job:other': '"text"',
  };
  const all = await list(read);
  assert.equal(all.ok, true);
  assert.deepEqual(
    all.jobs.map((job) => job.id),
    ['new', 'old'],
  );
  assert.deepEqual((await list(read, ' old ')).jobs, [JSON.parse(read['couchcall:job:old'])]);
  assert.deepEqual(await list(read, 'gone'), { ok: true, jobs: [] });
  assert.deepEqual(await list({}), { ok: true, jobs: [] });
  assert.deepEqual(await list(undefined), { ok: true, jobs: [] });
});

test('jobs that could not be read are not reported as no jobs', async () => {
  const out = await list({ error: 'connect ECONNREFUSED' });
  assert.equal(out.ok, false);
  assert.match(out.text, /couldn't reach Valkey/);
});

// --- The connections -------------------------------------------------------------

test('a command of MCP comes through its own webhook and skips the model', () => {
  assert.equal(node('Command from relay').parameters.responseMode, 'onReceived');
  assert.equal(node('Command from MCP').parameters.path, 'couchcall-subtitle-commands-mcp');
  // The work takes long, so the call is answered at once, as the relay's is.
  assert.equal(node('Command from MCP').parameters.responseMode, 'onReceived');
  assert.deepEqual(node('Command from MCP').credentials, node('Command from relay').credentials);
  assert.deepEqual(targets('Command from MCP'), ['Settings']);
  assert.deepEqual(targets('Settings'), ['Asked through MCP?']);
  assert.deepEqual(targets('Asked through MCP?', 0), ['Read the fields']);
  assert.deepEqual(targets('Asked through MCP?', 1), ['Count this message']);
  assert.deepEqual(targets('Read the fields'), ['Check the answer']);
});

test('the jobs are read through a webhook that answers with the list', () => {
  const { parameters, credentials } = node('Jobs from MCP');
  assert.equal(parameters.path, 'couchcall-jobs-mcp');
  assert.equal(parameters.responseMode, 'lastNode');
  assert.deepEqual(credentials, node('Command from relay').credentials);
  // See the test of the commands workflow for why no step answers by itself.
  assert.deepEqual(
    workflow.nodes.filter(({ type }) => type === 'n8n-nodes-base.respondToWebhook'),
    [],
  );
  assert.deepEqual(targets('Jobs from MCP'), ['Read the jobs']);
  assert.deepEqual(node('Read the jobs').parameters, {
    operation: 'keys',
    keyPattern: 'couchcall:job:*',
    getValues: true,
  });
  // A failed read is told to the caller, and no job gives a list all the same.
  assert.equal(node('Read the jobs').onError, 'continueRegularOutput');
  assert.equal(node('Read the jobs').alwaysOutputData, true);
  assert.deepEqual(targets('Read the jobs'), ['List the jobs']);
  assert.equal(workflow.connections['List the jobs'], undefined);
});

test('Settings tells a command of MCP by its webhook, and keeps the id of its job', () => {
  const settings = Object.fromEntries(
    node('Settings').parameters.assignments.assignments.map(({ name, value }) => [name, value]),
  );
  assert.equal(settings.source, "={{ $('Command from MCP').isExecuted ? 'mcp' : 'chat' }}");
  assert.equal(settings.job, "={{ $json.body.job ?? '' }}");
  assert.equal(settings.started_at, '={{ $now.toUTC().toISO() }}');
});

test('every way to Telegram passes a check that turns a command of MCP away', () => {
  const checks = {
    'Send reply': ['Reply to MCP?', 'Note that nothing started', 'Save that nothing started', []],
    'Say that it starts': ['Start for MCP?', 'Note that it started', 'Save the start', ['Transcribe?']],
    'Write the progress': ['Progress for MCP?', 'Note how far it is', 'Save the progress', []],
    'Say how it went': ['Outcome for MCP?', 'Note how it went', 'Save the outcome', ['What to release']],
  };
  const senders = workflow.nodes.filter(({ type }) => type === 'n8n-nodes-base.telegram').map(({ name }) => name);
  assert.deepEqual(senders.sort(), Object.keys(checks).sort());

  for (const [sender, [check, noted, saved, after]] of Object.entries(checks)) {
    const leading = Object.entries(workflow.connections).flatMap(([from, { main }]) =>
      main.flatMap((output, index) => ((output ?? []).some((to) => to.node === sender) ? [`${from}:${index}`] : [])),
    );
    assert.deepEqual(leading, [`${check}:1`], sender);
    const [{ leftValue, rightValue, operator }] = node(check).parameters.conditions.conditions;
    assert.deepEqual(operator, { type: 'string', operation: 'equals' });
    assert.equal(leftValue, "={{ $('Settings').first().json.source }}");
    assert.equal(rightValue, 'mcp');
    // In place of the message, the same text is noted, and the run goes on
    // where it would after the message.
    assert.deepEqual(targets(check, 0), [noted]);
    assert.deepEqual(targets(noted), [saved]);
    assert.deepEqual(targets(saved), after);
    assert.deepEqual(targets(sender), after, sender);
  }
});

test('a note is kept for a day, and one that fails does not stop the work', () => {
  const saves = workflow.nodes.filter(({ name }) => /^Save (that|the) /.test(name));
  assert.equal(saves.length, 5);
  for (const { name, parameters, onError } of saves) {
    assert.deepEqual(
      parameters,
      {
        operation: 'set',
        key: '={{ $json.key }}',
        value: '={{ $json.value }}',
        keyType: 'string',
        expire: true,
        ttl: 86400,
      },
      name,
    );
    assert.equal(onError, 'continueRegularOutput', name);
  }
});

test('the episode is noted inside the loop, before its file is fetched', () => {
  assert.deepEqual(targets('One at a time', 1), ['Episode for MCP?']);
  assert.deepEqual(targets('Episode for MCP?', 0), ['Note the episode']);
  assert.deepEqual(targets('Episode for MCP?', 1), ['Get the subtitle']);
  assert.deepEqual(targets('Note the episode'), ['Save the episode']);
  assert.deepEqual(targets('Save the episode'), ['Get the subtitle']);
  // The file is that of the loop's item, whichever way led here.
  assert.match(
    node('Get the subtitle').parameters.url,
    /encodeURIComponent\(\$\('One at a time'\)\.first\(1\)\.json\.path\)/,
  );
});

// Its first output is the one for MCP only while the check is "equals".
test('every check for MCP is true only for a call that came through MCP', () => {
  const checks = workflow.nodes.filter(({ type, name }) => type === 'n8n-nodes-base.if' && name.endsWith('MCP?'));
  assert.equal(checks.length, 6);
  for (const { name, parameters } of checks) {
    assert.deepEqual(
      parameters.conditions.conditions.map(({ leftValue, rightValue, operator }) => ({
        leftValue,
        rightValue,
        operator,
      })),
      [
        {
          leftValue: "={{ $('Settings').first().json.source }}",
          rightValue: 'mcp',
          operator: { type: 'string', operation: 'equals' },
        },
      ],
      name,
    );
  }
});
