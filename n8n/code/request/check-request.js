// Reads the model's answer and applies the rules a request must pass.
// Output: { ok: true, request } or { ok: false, reply }.

const UNCLEAR = "I couldn't understand that request. Try wording it differently.";
const fail = (reply) => [{ json: { ok: false, reply } }];

let answer;
try {
  let content = $input.first().json.choices[0].message.content;
  if (typeof content !== 'string') content = JSON.stringify(content);
  // Some models wrap their JSON in a Markdown code block.
  content = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  answer = JSON.parse(content);
} catch (error) {
  return fail(UNCLEAR);
}
if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return fail(UNCLEAR);

const text = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const whole = (value, min, max) => (Number.isInteger(value) && value >= min && value <= max ? value : null);

const reason = text(answer.reason);
if (answer.intent === 'not_a_request') {
  return fail(
    reason ?? 'That doesn\'t look like a download request. Send me a film title, for example "get me Metropolis".',
  );
}
if (answer.intent === 'unsupported') {
  return fail(reason ?? "I can't do that yet. Ask for one title at a time.");
}
if (answer.intent !== 'download') return fail(UNCLEAR);

const title = text(answer.title);
const mediaType = ['movie', 'tv'].includes(answer.media_type) ? answer.media_type : null;
if (!title || !mediaType) return fail("I couldn't tell what you want to download.");

// For year, season and episode, null means the message did not state one. A number
// that was stated but is out of range is refused, so that it is never treated
// as "not stated": "S01E00" must not turn into a request for all of season 1.
const stated = (value) => value !== null && value !== undefined;
const shown = (value) => (['number', 'string'].includes(typeof value) ? ` ${value}` : '');

const year = whole(answer.year, 1880, 2100);
if (year === null && stated(answer.year)) {
  return fail(`Year${shown(answer.year)} is not a valid year. Use a year from 1880 to 2100.`);
}

const season = whole(answer.season, 0, 1000);
const episode = whole(answer.episode, 1, 10000);
if (mediaType === 'tv') {
  if (season === null && stated(answer.season)) {
    return fail(`Season${shown(answer.season)} is not a valid season number. Use a number from 0 to 1000.`);
  }
  if (season === null) {
    return fail(
      'TV requests need a season, for example "Lantern Keeper season 2" or "Lantern Keeper S02E03". Downloading a whole show is not supported yet.',
    );
  }
  if (episode === null && stated(answer.episode)) {
    return fail(`Episode${shown(answer.episode)} is not a valid episode number. Use a number from 1 to 10000.`);
  }
}

// Subtitles and their translation by AI: true or false only when the message
// says so, otherwise null. Null is kept, not turned into true here, because
// the steps that follow treat "asked for" and "not mentioned" differently: a
// show that has its subtitles turned off keeps that until a request asks for
// them again. Anything but false still means subtitles; a translation has to
// be asked for. Without subtitles there is nothing to translate, so nothing
// is said about the translation: "no subs" is not a declined translation,
// which a later request for an episode of the season would inherit.
const choice = (value) => (value === true || value === false ? value : null);
const subtitles = choice(answer.subtitles);
const translate = subtitles === false ? null : choice(answer.translate);

return [
  {
    json: {
      ok: true,
      request: {
        media_type: mediaType,
        title,
        year,
        season,
        episode,
        // No resolution in the message means 1080p.
        resolution: answer.resolution === '2160p' ? '2160p' : '1080p',
        language: answer.language === 'sr' ? 'sr' : 'en',
        subtitles,
        translate,
      },
    },
  },
];
