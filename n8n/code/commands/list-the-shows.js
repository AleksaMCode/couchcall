// Lists the shows in the library, for /tv all and /tv <number>.
//
// Only shows that have an episode file are listed, each with its seasons that
// do: "S1-S3, S5 (4 of 8)". A season without a number in brackets is complete.
// The count is of all its episodes, including those that have not aired yet.
// "all" is sorted by title, the way Sonarr sorts (without "The"). A number
// gives the shows with the latest episode first, by the day its file arrived;
// see "List the films" for what that day is.
// Output: { title, empty, lines }: the heading, what to say when there is
// nothing to list, and one line for each show.

const { action, count } = $('Settings').first().json;

const shows = $('Get the shows')
  .all()
  .map((item) => item.json)
  .filter((show) => show?.statistics?.episodeFileCount > 0);

// When the latest file of each show arrived. A show whose files could not be
// read is placed by the day it was added to Sonarr.
const latest = new Map();
if ($('Get their episode files').isExecuted) {
  for (const { json: file } of $('Get their episode files').all()) {
    const arrived = Date.parse(file?.dateAdded ?? '');
    if (arrived > (latest.get(file.seriesId) ?? 0)) latest.set(file.seriesId, arrived);
  }
}
const time = (show) => latest.get(show.id) ?? (Date.parse(show.added ?? '') || 0);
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

shows.sort(action === 'latest' ? (a, b) => time(b) - time(a) || byTitle(a, b) : byTitle);
const listed = action === 'latest' ? shows.slice(0, count) : shows;

return [
  {
    json: {
      title:
        action === 'latest'
          ? `Latest TV shows: ${listed.length} of ${shows.length}`
          : `TV shows in the library: ${shows.length}`,
      empty: 'There are no TV shows in the library yet.',
      lines: listed.map((show) => [name(show), seasons(show)].filter(Boolean).join(': ')),
    },
  },
];
