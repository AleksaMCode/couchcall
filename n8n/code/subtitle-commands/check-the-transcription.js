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
// Output: { state: 'wait', misses } to ask again, or { state: 'done', text,
// saved, scan_url }. saved says whether a subtitle file was written, and
// scan_url is where Bazarr is told to look at the files of the title again.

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
const done = (text, saved = false) => [{ json: { state: 'done', text, saved, scan_url } }];
const wait = (misses = 0) => [{ json: { state: 'wait', misses } }];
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
  // The output of the last check comes back through the wait.
  const misses = Number($('Wait for the transcription').last().json.misses ?? 0) + 1;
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
  return wait();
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
