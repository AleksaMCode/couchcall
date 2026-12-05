// Turns an event from Radarr or Sonarr into the message for the chat.
//
// Both applications call this workflow when they grab a release, import a
// file, or cannot go on with a download by themselves. The two send nearly
// the same data; a film arrives as "movie", a show as "series" with the
// episodes concerned. Every other kind of event is ignored.
// Output: { kind: 'ignore' }, or one item { kind: 'test' | 'grab' | 'import' |
// 'failed', app, who_key, text } for each place to look for who asked.
// who_key is where the request workflow noted the chats that asked: one key
// for a film, and for a show the key of each season and of each episode the
// event is about. For a test there is none.

const event = $('Event from Radarr or Sonarr').first().json.body ?? {};

const ignore = [{ json: { kind: 'ignore' } }];
const isShow = Boolean(event.series);
const isFilm = Boolean(event.movie);
if (!isShow && !isFilm) return ignore;

const app = isShow ? 'Sonarr' : 'Radarr';
const message = (kind, keys, text) =>
  (keys.length > 0 ? keys : [null]).map((who_key) => ({ json: { kind, app, who_key, text } }));

// The connection test of Settings > Connect. Answering it in the chat shows
// that events arrive and that the bot can write there.
if (event.eventType === 'Test') {
  return message('test', [], `${app} can reach Couchcall. Its downloads will be reported here.`);
}

const withYear = (title, year) =>
  year && !new RegExp(`\\(${year}\\)\\s*$`).test(title) ? `${title} (${year})` : title;

// "S02E03", "S02E01-E10" for episodes in a row, or "season 2 (3 episodes)".
const pad = (number) => String(number).padStart(2, '0');
const episodesLabel = (episodes) => {
  const list = [...episodes].sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
  if (list.length === 0) return '';
  const seasons = [...new Set(list.map((episode) => episode.seasonNumber))];
  if (seasons.length > 1) return `${list.length} episodes`;
  const season = `S${pad(seasons[0])}`;
  const numbers = list.map((episode) => episode.episodeNumber);
  if (numbers.length === 1) return `${season}E${pad(numbers[0])}`;
  const inARow = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (inARow) return `${season}E${pad(numbers[0])}-E${pad(numbers[numbers.length - 1])}`;
  return `season ${seasons[0]} (${numbers.length} episodes)`;
};

// More keys than this are not looked up; a show's whole run in one event is
// far below it.
const MAX_KEYS = 200;

let name;
let keys;
if (isShow) {
  const part = episodesLabel(event.episodes ?? []);
  name = [withYear(event.series.title, event.series.year), part].filter(Boolean).join(' ');
  // A request for a season is noted under the season, one for an episode
  // under the episode. Each episode of the event can belong to either.
  const show = `couchcall:who:tv:${event.series.tvdbId}`;
  const list = (event.episodes ?? []).filter((episode) => Number.isInteger(episode.seasonNumber));
  keys = [
    ...new Set([
      ...list.map((episode) => `${show}:s${episode.seasonNumber}`),
      ...list
        .filter((episode) => Number.isInteger(episode.episodeNumber))
        .map((episode) => `${show}:s${episode.seasonNumber}:e${episode.episodeNumber}`),
    ]),
  ].slice(0, MAX_KEYS);
} else {
  const tmdbId = event.movie.tmdbId || event.remoteMovie?.tmdbId;
  name = withYear(event.movie.title, event.movie.year);
  keys = [`couchcall:who:movie:${tmdbId}`];
}

const size = (bytes) => {
  if (!bytes) return '';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? ` (${gb.toFixed(1)} GB)` : ` (${Math.max(1, Math.round(bytes / 1024 ** 2))} MB)`;
};

if (event.eventType === 'Grab') {
  const release = event.release ?? {};
  const title = release.releaseTitle ? `: ${release.releaseTitle}` : '';
  return message('grab', keys, `Downloading ${name}${title}${size(release.size)}`);
}

if (event.eventType === 'Download') {
  return message(
    'import',
    keys,
    event.isUpgrade ? `Imported into the library in better quality: ${name}` : `Imported into the library: ${name}`,
  );
}

if (event.eventType === 'ManualInteractionRequired') {
  // The reasons Radarr or Sonarr give, without repeating one that several
  // files share.
  const reasons = [
    ...new Set((event.downloadStatusMessages ?? []).flatMap((status) => status.messages ?? []).filter(Boolean)),
  ];
  const why = reasons.length > 0 ? ` ${reasons.slice(0, 3).join(' ')}` : '';
  return message('failed', keys, `Download failed: ${name}.${why} Look at Activity > Queue in ${app}.`);
}

return ignore;
