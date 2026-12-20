// Reads the model's answer and applies the rules a command must pass.
// Output: { ok: true, request } or { ok: false, reply }. request has the
// command, the titles to look for, media ('movie', 'tv' or null when the
// message does not say), year, season, episode, and for /translate the
// languages from and to.

const settings = $('Settings').first().json;
const fail = (reply) => [{ json: { ok: false, reply } }];

const { command } = settings;
if (command !== 'subtitles' && command !== 'translate') return fail("I don't know that command.");

const code = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const from = code(settings.translate_from) || 'en';
const to = code(settings.translate_to);
if (command === 'translate') {
  if (to === '') return fail('Translation is turned off: SUBTITLE_TRANSLATE_TO is not set.');
  // Bazarr lists subtitles under two-letter codes.
  if (![from, to].every((value) => /^[a-z]{2}$/.test(value)) || from === to) {
    return fail(
      'Translation is not set up correctly: SUBTITLE_TRANSLATE_FROM and SUBTITLE_TRANSLATE_TO must be two different two-letter codes.',
    );
  }
}

const UNCLEAR = `I couldn't tell which title you mean. Try, for example, "/${command} Metropolis".`;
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
} catch {
  return fail(UNCLEAR);
}
if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return fail(UNCLEAR);
if (answer.several === true) return fail('One at a time, please: one film, one season or one episode.');

const titles = [answer.title, answer.written]
  .filter((value) => typeof value === 'string' && value.trim() !== '')
  .map((value) => value.trim());
if (titles.length === 0) return fail(UNCLEAR);

// A number that was stated but makes no sense is refused, so that it is never
// treated as "not stated".
const stated = (value) => value !== null && value !== undefined;
const whole = (value, min, max) => (Number.isInteger(value) && value >= min && value <= max ? value : null);
const season = whole(answer.season, 0, 1000);
const episode = whole(answer.episode, 1, 10000);
const year = whole(answer.year, 1880, 2100);
if (season === null && stated(answer.season)) return fail('That is not a valid season number.');
if (episode === null && stated(answer.episode)) return fail('That is not a valid episode number.');
if (year === null && stated(answer.year)) return fail('That is not a valid year. Use one from 1880 to 2100.');
if (season === null && episode !== null) {
  return fail(`Say which season the episode is in, for example "/${command} ${titles[0]} S01E03".`);
}

const media = season !== null ? 'tv' : ['movie', 'tv'].includes(answer.media_type) ? answer.media_type : null;
return [
  {
    json: {
      ok: true,
      request: { command, titles, media, year, season, episode, from, to },
    },
  },
];
