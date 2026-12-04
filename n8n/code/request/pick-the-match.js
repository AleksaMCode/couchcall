// Chooses the film from Radarr's lookup results. The lookup decides whether
// a request is clear: exactly one film with the requested title (and year,
// when one was given) is used. Anything else ends with a reason.
// Output: { ok: true, movie, name } or { ok: false, reply }.

const request = $('Check request').first().json.request;
const fail = (reply) => [{ json: { ok: false, reply } }];

// Lower case, no accents, no punctuation: "Dune: Part Two" equals "dune part two".
const normalise = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const label = (film) => (film.year ? `${film.title} (${film.year})` : film.title);

const seen = new Set();
const candidates = $input
  .all()
  .map((item) => item.json)
  .filter((film) => film && film.tmdbId && !seen.has(film.tmdbId) && seen.add(film.tmdbId));

const asked = request.year ? `${request.title} (${request.year})` : request.title;
if (candidates.length === 0) return fail(`Nothing found for "${asked}".`);

const withTitle = (title) => {
  const wanted = normalise(title);
  return candidates.filter((film) => normalise(film.title) === wanted || normalise(film.originalTitle) === wanted);
};

// A request can carry its year at the end of the title ("Dune (2021)" with no
// year given separately). The title is first tried as it was written. Only
// when no film has that title is the year taken off it and used as the year.
let title = String(request.title ?? '').trim();
let year = request.year;
let matches = withTitle(title);
const tag = title.match(/^(.*\S)\s*\((\d{4})\)$/);
if (matches.length === 0 && tag) {
  title = tag[1];
  year = year ?? Number(tag[2]);
  matches = withTitle(title);
}
if (year) matches = matches.filter((film) => film.year === year);

if (matches.length === 0) {
  const closest = candidates.slice(0, 3).map(label).join(', ');
  return fail(`No exact match for "${asked}". Closest: ${closest}.`);
}
if (matches.length > 1) {
  const years = matches.map((film) => film.year).join(', ');
  return fail(`Several films match "${asked}" (${years}). Add the year, for example "${title} ${matches[0].year}".`);
}

const movie = matches[0];
const name = label(movie);

// A lookup result that Radarr already has carries its own id.
if (movie.id) {
  if (movie.hasFile) return fail(`${name} is already in the library.`);
  if (movie.monitored) return fail(`${name} was already requested. Radarr is still looking for it.`);
  return fail(`${name} is in Radarr but not monitored, so nothing is searching for it. Turn monitoring on for it in Radarr.`);
}

return [{ json: { ok: true, movie, name } }];
