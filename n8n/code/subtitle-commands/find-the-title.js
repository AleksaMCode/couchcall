// Finds the film or show in the library that a command names.
//
// Unlike a request for a download, this only has to tell apart what Radarr
// and Sonarr already have. So a film and a show are both looked for unless
// the message says which it is, and a title that is only part of one in the
// library is enough when nothing matches better. If more than one title is
// left, the reply says how to tell them apart.
// Output: { ok: true, media, id, name, ask, season, episode, lookup_url,
// profile_url } or { ok: false, reply }. ask is how the title is written in a
// command. The addresses are Bazarr's: what it lists for the title, and the
// entry that has the language profile.

const { request } = $('Check the answer').first().json;
const settings = $('Settings').first().json;
const fail = (reply) => [{ json: { ok: false, reply } }];

const read = (node) =>
  $(node)
    .all()
    .map((item) => item.json);
const answers = { movie: read('Get the films'), tv: read('Get the shows') };
const wantedMedia = request.media === null ? ['movie', 'tv'] : [request.media];
// An answer that is an error has no titles. Going on with the other library
// alone could pick the wrong title.
for (const media of wantedMedia) {
  if (answers[media].some((item) => item.error !== undefined)) {
    return fail(
      `I couldn't reach ${media === 'movie' ? 'Radarr' : 'Sonarr'}. Check that it is running, then try again.`,
    );
  }
}

// Lower case, no accents, no punctuation, and without the year or country
// that TVDB adds to some titles ("Captain Orbit (2005)").
const normalise = (value) =>
  String(value ?? '')
    .replace(/\s*\((\d{4}|[A-Z]{2})\)\s*$/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const library = wantedMedia.flatMap((media) =>
  answers[media]
    .filter((item) => item.id && item.title)
    .map((item) => ({
      media,
      id: item.id,
      title: item.title,
      year: item.year,
      name: item.year && !/\(\d{4}\)\s*$/.test(item.title) ? `${item.title} (${item.year})` : item.title,
      here: media === 'movie' ? item.hasFile === true : item.statistics?.episodeFileCount > 0,
      main: [item.title, item.originalTitle].map(normalise),
      others: (item.alternateTitles ?? []).map((other) => normalise(other?.title)),
    })),
);

const wanted = [...new Set(request.titles.map(normalise))].filter(Boolean);
const tests = [
  (item) => wanted.some((title) => item.main.includes(title)),
  (item) => wanted.some((title) => item.others.includes(title)),
  (item) => wanted.some((title) => item.main.some((other) => ` ${other} `.includes(` ${title} `))),
];
const asked = request.year ? `${request.titles[0]} (${request.year})` : request.titles[0];
const ofYear = library.filter((item) => !request.year || item.year === request.year);
const matches = tests.map((test) => ofYear.filter(test)).find((found) => found.length > 0) ?? [];
if (matches.length === 0) return fail(`I couldn't find "${asked}" in the library.`);

const here = matches.filter((item) => item.here);
if (here.length === 0) {
  return fail(
    matches.length === 1
      ? `${matches[0].name} has not been downloaded yet.`
      : `Nothing called "${asked}" has been downloaded yet.`,
  );
}
if (here.length > 1) {
  const kind = (item) => (item.media === 'movie' ? 'film' : 'show');
  const shown = here.slice(0, 10).map((item) => `• ${item.name}, a ${kind(item)}`);
  if (here.length > shown.length) shown.push(`and ${here.length - shown.length} more`);
  return fail(
    `Several titles in the library match "${asked}":\n${shown.join('\n')}\nSend the command again with the full title, the year, or the word "film" or "show".`,
  );
}

const [found] = here;
const { season, episode } = request;
if (found.media === 'tv' && season === null) {
  // /transcribe does one episode, so it is not shown a season.
  if (request.command === 'transcribe') {
    return fail(`${found.name} is a show. Say which episode, for example "/transcribe ${found.name} S01E03".`);
  }
  return fail(
    `${found.name} is a show. Say which season or episode, for example "/${request.command} ${found.name} season 1" or "/${request.command} ${found.name} S01E03".`,
  );
}

// A video takes long to transcribe and costs money, so only one is done.
if (request.command === 'transcribe' && found.media === 'tv' && episode === null) {
  return fail(
    `One episode at a time, please: say which one, for example "/transcribe ${found.name} S${String(season).padStart(2, '0')}E01".`,
  );
}

const two = (number) => String(number).padStart(2, '0');
const part = found.media === 'movie' ? '' : episode === null ? ` season ${season}` : ` S${two(season)}E${two(episode)}`;
const bazarr = String(settings.bazarr_url ?? '').replace(/\/+$/, '');
const film = `${bazarr}/api/movies?radarrid[]=${found.id}`;
return [
  {
    json: {
      ok: true,
      media: found.media,
      id: found.id,
      title: found.name,
      name: `${found.name}${part}`,
      season,
      episode,
      lookup_url: found.media === 'movie' ? film : `${bazarr}/api/episodes?seriesid[]=${found.id}`,
      profile_url: found.media === 'movie' ? film : `${bazarr}/api/series?seriesid[]=${found.id}`,
    },
  },
];
