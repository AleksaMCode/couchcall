// Decides whether the subtitle is translated.
//
// By now Bazarr has had time to look for the other languages. If the film or
// episode has a subtitle in the language to translate to, or in one of the
// languages named in the settings, nothing is done. Otherwise the translation
// starts, and the chat is told.
// Output: { action: 'stop' }, or one item { action: 'translate' | 'fail',
// name, from_name, to_name, text, who_key } for each place to look for who
// asked. who_key is where the request workflow noted the chats that asked:
// one key for a film, and for an episode the key of its season and its own.
// translate_key is where it noted, for the same film, season or episode,
// whether the request allowed a translation by AI.

const message = $('Read the message').first().json;
const title = $('Ask Bazarr what the title has').first().json.data?.[0];

const languageName = (code) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
};
const from_name = languageName(message.from);
const to_name = languageName(message.to);

const result = (action, name, keys, text) =>
  (keys.length > 0 ? keys : [null]).map((who_key) => ({
    json: {
      action,
      name,
      from_name,
      to_name,
      text,
      who_key,
      translate_key: who_key === null ? null : who_key.replace(/^couchcall:who:/, 'couchcall:translate:'),
    },
  }));

if (!title) {
  return result('fail', null, [], 'AI-powered translation failed: Bazarr does not list the title of the subtitle.');
}

// What the title has, inside the video file or next to it. A forced subtitle
// does not count: it only covers the parts spoken in another language.
const has = new Set(
  (title.subtitles ?? [])
    .filter((subtitle) => !subtitle.forced)
    .map((subtitle) => String(subtitle.code2 ?? '').toLowerCase()),
);
if (message.stop.some((language) => has.has(language))) return [{ json: { action: 'stop' } }];

const withYear = (name, year) => (year && !new RegExp(`\\(${year}\\)\\s*$`).test(name) ? `${name} (${year})` : name);
const pad = (number) => String(number).padStart(2, '0');

let name;
let keys;
if (message.media === 'episode') {
  const show = $('Get the show').first().json.data?.[0] ?? {};
  name = `${withYear(show.title ?? 'an episode', show.year)} S${pad(title.season)}E${pad(title.episode)}`;
  const season = `couchcall:who:tv:${show.tvdbId}:s${title.season}`;
  keys = show.tvdbId ? [season, `${season}:e${title.episode}`] : [];
} else {
  const film = $('Get the film').first().json;
  name = withYear(film.title ?? title.title ?? 'a film', film.year ?? title.year);
  keys = film.tmdbId ? [`couchcall:who:movie:${film.tmdbId}`] : [];
}

if (!message.entries.some((entry) => entry.text !== '')) {
  return result(
    'fail',
    name,
    keys,
    `AI-powered translation failed for ${name}: the ${from_name} subtitle file could not be read.`,
  );
}

return result(
  'translate',
  name,
  keys,
  `Starting AI-powered translation of the subtitles for ${name}, from ${from_name} to ${to_name}.`,
);
