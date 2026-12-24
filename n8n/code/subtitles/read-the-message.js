// Reads what Bazarr sent after saving a subtitle file, or what the /translate
// command sent about a file that is there already.
//
// Bazarr calls this workflow for every subtitle it saves, in any language,
// with the language, the id of the film or episode, and the text of the file.
// Only a subtitle in the language to translate from is of interest, and only
// when a language to translate to is set.
//
// A translation on command does not wait for other languages, and only a
// subtitle in the language to translate to makes it unnecessary. It is
// translated from the language its file is in, which the command chose: the
// one its message named, or the setting.
// Output: { kind: 'ignore', why }, or { kind: 'translate', media: 'movie' |
// 'episode', id, series_id, from, to, stop, wait_seconds, entries, on_command,
// only_download_key, and the addresses to ask about the title and to hand the
// translation to }. only_download_key is where the /subtitles command notes that
// nothing is to be translated; a translation on command has none.

const settings = $('Settings').first().json;
const on_command = $('Translation on command').isExecuted;
const message =
  (on_command ? $('Translation on command').first().json : $('Subtitle from Bazarr').first().json.body) ?? {};

const ignore = (why) => [{ json: { kind: 'ignore', why } }];
const code = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
// A language is named by the two-letter code Bazarr lists subtitles under and
// takes an uploaded file in. A three-letter code would never match either.
const isCode = (value) => /^[a-z]{2}$/.test(value);

const to = code(settings.translate_to);
if (to === '') return ignore('no language to translate to is set');
// Bazarr sends "en", or with a mark: "en:hi" for the hard of hearing and
// "en:forced" for a file that only covers the parts spoken in another
// language. A forced file is not the whole dialogue.
const [language, mark] = code(message.language).split(':');
const from = on_command && isCode(language) ? language : code(settings.translate_from) || 'en';
if (!isCode(to) || !isCode(from) || to === from) return ignore('the language settings cannot be used');
if (language !== from) return ignore('not the language to translate from');
if (mark === 'forced') return ignore('a forced subtitle is not the whole dialogue');

const id = Number(message.id);
if (!Number.isSafeInteger(id) || id <= 0) return ignore('no id of a film or episode');
// An episode comes with the id of its show, a film without.
const series = Number(message.series_id);
const isEpisode = Number.isSafeInteger(series) && series > 0;

// The entries of the file: the time each is shown at, and its text. A time
// line starts an entry; the number on the line before it belongs to no text.
const TIME = /^\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/;
const lines = String(message.srt ?? '')
  .replace(/^﻿/, '')
  .replace(/\r\n?/g, '\n')
  .split('\n');
const starts = lines.flatMap((line, index) => (TIME.test(line) ? [index] : []));
const entries = starts.map((start, position) => {
  const last = position + 1 === starts.length;
  let end = last ? lines.length : starts[position + 1];
  if (!last && /^\s*\d+\s*$/.test(lines[end - 1])) end -= 1;
  const text = lines
    .slice(start + 1, end)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  return { time: lines[start].trim(), text };
});

// The languages that make a translation unnecessary: the one to translate to,
// and those named in the settings.
const stop = [
  ...new Set([
    to,
    ...String(on_command ? '' : (settings.skip_if ?? ''))
      .split(',')
      .map(code)
      .filter(isCode),
  ]),
];

const minutes = Number(settings.wait_minutes);
const usual = Number.isFinite(minutes) && minutes >= 0 ? Math.max(1, Math.round(minutes * 60)) : 300;
const wait_seconds = on_command ? 1 : usual;

const base = (url) => String(url ?? '').replace(/\/+$/, '');
const bazarr = base(settings.bazarr_url);
const saveAs = `language=${to}&forced=false&hi=false`;

return [
  {
    json: {
      kind: 'translate',
      media: isEpisode ? 'episode' : 'movie',
      id,
      series_id: isEpisode ? series : null,
      from,
      to,
      stop,
      wait_seconds,
      entries,
      on_command,
      only_download_key: on_command
        ? 'couchcall:only-download:none'
        : `couchcall:only-download:${isEpisode ? 'episode' : 'movie'}:${id}`,
      lookup_url: isEpisode ? `${bazarr}/api/episodes?episodeid[]=${id}` : `${bazarr}/api/movies?radarrid[]=${id}`,
      show_url: isEpisode ? `${bazarr}/api/series?seriesid[]=${series}` : null,
      film_url: isEpisode ? null : `${base(settings.radarr_url)}/api/v3/movie/${id}`,
      upload_url: isEpisode
        ? `${bazarr}/api/episodes/subtitles?seriesid=${series}&episodeid=${id}&${saveAs}`
        : `${bazarr}/api/movies/subtitles?radarrid=${id}&${saveAs}`,
    },
  },
];
