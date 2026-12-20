// Lists the films in the library, for /films all and /films <number>.
//
// Only films that have a file are listed, however the file got there. "all" is
// sorted by title, the way Radarr sorts (without "The"). A number gives the
// latest ones first, by the day their file arrived. A film that was replaced
// by a better file counts from that day, and an imported library from the day
// of the import.
// Output: { title, empty, lines }: the heading, what to say when there is
// nothing to list, and one line for each film.

const { action, count } = $('Settings').first().json;

const films = $input
  .all()
  .map((item) => item.json)
  .filter((film) => film && film.hasFile === true);

const time = (film) => Date.parse(film.movieFile?.dateAdded ?? film.added ?? '') || 0;
const byTitle = (a, b) =>
  String(a.sortTitle ?? a.title).localeCompare(String(b.sortTitle ?? b.title), 'en', { numeric: true }) ||
  (a.year ?? 0) - (b.year ?? 0);

films.sort(action === 'latest' ? (a, b) => time(b) - time(a) || byTitle(a, b) : byTitle);
const listed = action === 'latest' ? films.slice(0, count) : films;

return [
  {
    json: {
      title:
        action === 'latest'
          ? `Latest films: ${listed.length} of ${films.length}`
          : `Films in the library: ${films.length}`,
      empty: 'There are no films in the library yet.',
      lines: listed.map((film) => (film.year ? `${film.title} (${film.year})` : film.title)),
    },
  },
];
