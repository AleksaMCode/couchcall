// Lists the shows in the library, for /tv all and /tv <number>, or only says
// how many there are, for /tv count.
//
// Only shows that have an episode file are listed or counted. Each is listed
// with its seasons that do: "S1-S3, S5 (4 of 8)". A season without a number in
// brackets is complete. The number is of all its episodes, including those that
// have not aired yet. "all" is sorted by title, the way Sonarr sorts (without "The"). A number
// gives the shows with the latest episode first, by the day its file arrived;
// see "List the films" for what that day is. A show whose files could not be
// read has no such day. It is not given a place, but named under the list.
// Output: { title, empty, lines }: the heading, what to say when there is
// nothing to list, and one line for each show.

const { action, count } = $('Settings').first().json;

const shows = $('Get the shows')
  .all()
  .map((item) => item.json)
  .filter((show) => show?.statistics?.episodeFileCount > 0);

// When the latest file of each show arrived. The day a show was added to Sonarr
// says something else, so it does not stand in for one that is missing.
const latest = new Map();
if ($('Get their episode files').isExecuted) {
  for (const { json: file } of $('Get their episode files').all()) {
    const arrived = Date.parse(file?.dateAdded ?? '');
    if (arrived > (latest.get(file.seriesId) ?? 0)) latest.set(file.seriesId, arrived);
  }
}
const byTitle = (a, b) =>
  String(a.sortTitle ?? a.title).localeCompare(String(b.sortTitle ?? b.title), 'en', { numeric: true }) ||
  (a.year ?? 0) - (b.year ?? 0);

const seasons = (show) => {
  const held = (show.seasons ?? [])
    .filter((season) => season.statistics?.episodeFileCount > 0)
    .sort((a, b) => a.seasonNumber - b.seasonNumber);
  const parts = [];
  let run = null; // complete seasons that follow one another
  for (const { seasonNumber: number, statistics } of held) {
    if (number === 0) continue;
    const total = Math.max(statistics.totalEpisodeCount ?? 0, statistics.episodeFileCount);
    if (statistics.episodeFileCount < total) {
      parts.push(`S${number} (${statistics.episodeFileCount} of ${total})`);
      run = null;
    } else if (run && run.last === number - 1) {
      run.last = number;
      parts[parts.length - 1] = `S${run.first}-S${number}`;
    } else {
      run = { first: number, last: number };
      parts.push(`S${number}`);
    }
  }
  // Season 0. Few people have all of a show's specials, so they are not counted.
  if (held.some((season) => season.seasonNumber === 0)) parts.push('specials');
  return parts.join(', ');
};

// TVDB adds the year to some titles by itself.
const name = (show) => (show.year && !/\(\d{4}\)\s*$/.test(show.title) ? `${show.title} (${show.year})` : show.title);

const line = (show) => [name(show), seasons(show)].filter(Boolean).join(': ');

shows.sort(byTitle);
const none = 'There are no TV shows in the library yet.';
const total = `TV shows in the library: ${shows.length}`;
// No lines, so the number itself is what there is to say.
if (action === 'count') return [{ json: { title: total, empty: shows.length > 0 ? total : none, lines: [] } }];
if (action !== 'latest') return [{ json: { title: total, empty: none, lines: shows.map(line) } }];

const unknown = shows.filter((show) => !latest.has(show.id));
const listed = shows
  .filter((show) => latest.has(show.id))
  .sort((a, b) => latest.get(b.id) - latest.get(a.id) || byTitle(a, b))
  .slice(0, count);

// A line that starts with an empty one is a note, and gets no bullet.
const lines = listed.map(line);
if (listed.length > 0 && unknown.length > 0) {
  lines.push(
    '\nThis list may be incomplete. Sonarr did not say when the latest episode of these arrived:',
    ...unknown.map(line),
  );
}

return [
  {
    json: {
      title: `Latest TV shows: ${listed.length} of ${shows.length}`,
      // Naming the whole library would not help when no day is known at all.
      empty:
        shows.length > 0
          ? 'Sonarr did not say when the episodes of any show arrived, so I cannot tell which are the latest. Try again later.'
          : none,
      lines,
    },
  },
];
