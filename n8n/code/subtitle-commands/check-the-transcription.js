// Checks how far the transcriber is with the subtitles it makes from the
// sound of a video.
//
// The transcriber only says that it accepted the work, and does it in the
// background. So it is asked every half minute until it is done or has
// failed. It keeps what it knows about a job in its memory: after it was
// restarted it no longer knows the job, and the work has to be started again.
//
// The first run reads the answer to the start, the later ones the answer to
// the question how far it is. Both come with their HTTP status; an answer
// without one means the transcriber could not be reached.
//
// While it waits, the message that said the work started gets a second line
// with how far it is, such as "43%, about 12 min left", like the message of a
// download. The line is taken away again when the work has ended.
// Output: { state: 'wait', misses, shown, asked } to ask again, or { state: 'done',
// text, saved, scan_url }. saved says whether a subtitle file was written, and
// scan_url is where Bazarr is told to look at the files of the title again.
// Both also have edit, message_id and message: whether the first message is
// to be rewritten, which one it is, and what it then says. shown is the
// second line Telegram took last, asked the one it is given now.
//
// For the MCP server there is no message. The line is noted with its job
// while the work goes on, and how it ended is noted after this step.

const settings = $('Settings').first().json;
const found = $('Find the title').first().json;
const item = $('Leave out what is running').first().json;
const answer = $input.first()?.json ?? {};
const status = Number(answer.statusCode);
const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {};

const bazarr = String(settings.bazarr_url ?? '').replace(/\/+$/, '');
const scan_url =
  item.media === 'movie'
    ? `${bazarr}/api/movies?radarrid=${item.id}&action=scan-disk`
    : `${bazarr}/api/series?seriesid=${item.series_id}&action=scan-disk`;

// What the last check left behind comes back through the wait.
const before = $runIndex === 0 ? {} : ($('Wait for the transcription').last().json ?? {});
const mcp = settings.source === 'mcp';
// A line counts as shown once Telegram took it, or once Valkey saved it for
// the MCP server, so one that failed is sent again with the next check.
const written = () => {
  if (mcp) {
    const save = $('Save the progress');
    return save.isExecuted && (save.last()?.json ?? {}).error === undefined;
  }
  const node = $('Write the progress');
  const result = node.isExecuted ? (node.last()?.json ?? {}) : {};
  return result.result !== undefined || /not modified/i.test(JSON.stringify(result.error ?? ''));
};
const shown = (before.edit === true && written() ? before.asked : before.shown) ?? null;
// The message that said the work started. Without it nothing is rewritten.
const message_id = mcp ? null : ($('Say that it starts').first().json?.result?.message_id ?? null);
const rewrite = (line, waiting) => ({
  edit: (mcp ? waiting : message_id !== null) && line !== shown,
  message_id,
  message: line === null ? item.text : `${item.text}\n${line}`,
});

const done = (text, saved = false) => [{ json: { state: 'done', text, saved, scan_url, ...rewrite(null, false) } }];
// Without a new line the message keeps the one it has.
const wait = (misses = 0, line = shown) => [
  { json: { state: 'wait', misses, shown, asked: line, ...rewrite(line, true) } },
];

// "12 min", "2 h 5 min", as in the message of a download.
const duration = (seconds) => {
  if (!Number.isFinite(seconds) || seconds === null || seconds >= 86400) return null;
  if (seconds < 60) return 'less than a minute';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const rest = minutes % 60;
  return `about ${Math.floor(minutes / 60)} h${rest === 0 ? '' : ` ${rest} min`}`;
};
const progress = () => {
  if (body.stage === 'extracting') return 'Taking the sound out of the video';
  if (body.stage === 'writing') return 'Saving the subtitle file';
  const percent = Number.isInteger(body.percent) ? `${body.percent}%` : null;
  const left = duration(body.seconds_left);
  return [percent, left === null ? null : `${left} left`].filter(Boolean).join(', ') || shown;
};
// What the transcriber said went wrong, as a sentence.
const said = (fallback) => {
  const text = String(body.error ?? '').trim() || fallback;
  return /[.!?]$/.test(text) ? text : `${text}.`;
};

const UNREACHABLE = `I couldn't reach the transcriber. It is an optional part of the stack: check that it is running and that n8n has the credential "Transcriber secret", then try again.`;
const SECRET = `The transcriber refused the request: the credential "Transcriber secret" in n8n does not match TRANSCRIBER_SECRET.`;

if ($runIndex === 0) {
  if (!Number.isInteger(status)) return done(UNREACHABLE);
  if (status === 401) return done(SECRET);
  if (status === 423) {
    return done(
      `Subtitles for ${found.name} are still being made, by an earlier command that asked for another language. Send the command again when they are ready.`,
    );
  }
  if (status === 409) return done(`${found.name} already has these subtitles: ${said('the file is there')}`);
  if (status !== 202 || !body.id) {
    return done(`I couldn't start making subtitles for ${found.name}: ${said(`the transcriber answered ${status}`)}`);
  }
  return wait();
}

// Two tries a minute, for six hours.
const TRIES = 720;
// This many answers in a row may be missing before the wait is given up.
const MISSES = 10;
const STILL = `It may still finish: the subtitle then appears next to the video.`;

if (status === 404) {
  return done(
    `Making subtitles for ${found.name} was interrupted: the transcriber was restarted. Send the command again.`,
  );
}
if (status === 401) return done(SECRET);
if (status !== 200) {
  const misses = Number(before.misses ?? 0) + 1;
  if (misses >= MISSES) {
    return done(`I lost contact with the transcriber while it made subtitles for ${found.name}. ${STILL}`);
  }
  return wait(misses);
}

if (body.state === 'failed') return done(`I couldn't make subtitles for ${found.name}: ${said('it failed')}`);
if (body.state !== 'done') {
  if ($runIndex >= TRIES) {
    return done(`Making subtitles for ${found.name} takes longer than I wait for. ${STILL}`);
  }
  return wait(0, progress());
}

const languageName = (code) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
};
const code = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const language = code(body.language);
const name = languageName(language);
const heard = body.language_detected === true ? `, which I took to be ${name}` : '';
let text = `${name} subtitles for ${found.name} are ready. They were made with AI from the sound${heard}, so expect mistakes.`;

// What to send next to have them translated, when translation is set up.
const to = code(settings.translate_to);
if (to !== '' && to !== language) {
  const from = language === (code(settings.translate_from) || 'en') ? '' : ` from ${name}`;
  text += `\nSend "/translate ${found.name}${from}" to translate them into ${languageName(to)}.`;
}
return done(text, true);
