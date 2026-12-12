// Chooses the film from Radarr's lookup results. The lookup decides whether
// a request is clear: exactly one film with the requested title (and year,
// when one was given) is used. Anything else ends with a reason.
// Output: { ok: true, movie, name } or { ok: false, reply }.

const request = $('Check request').first().json.request;
const fail = (reply) => [{ json: { ok: false, reply } }];

// Lower case, no accents, no punctuation: "Saltmarsh: Part Two" equals "saltmarsh part two".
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

// The films with this title and, when a year is given, of that year.
const find = (title, year) => {
  const wanted = normalise(title);
  return candidates.filter(
    (film) =>
      (normalise(film.title) === wanted || normalise(film.originalTitle) === wanted) && (!year || film.year === year),
  );
};

// A request can carry its year at the end of the title ("Saltmarsh (2021)" with no
// year given separately). The title is first tried as it was written, with
// the year that was given separately, if any. Only when no film matches that
// is the year taken off the title. A year given separately still wins; the
// one from the title is used when there is no other.
let title = String(request.title ?? '').trim();
let matches = find(title, request.year);
const tag = title.match(/^(.*\S)\s*\((\d{4})\)$/);
if (matches.length === 0 && tag) {
  title = tag[1];
  matches = find(title, request.year ?? Number(tag[2]));
}

if (matches.length === 0) {
  const closest = candidates.slice(0, 3).map(label).join(', ');
  return fail(`No exact match for "${asked}". Closest: ${closest}.`);
}
if (matches.length > 1) {
  const years = matches.map((film) => film.year).join(', ');
  // A year only helps when it belongs to one of the films alone. Films that
  // share title and year cannot be told apart by anything a request can say.
  const alone = matches.find((film) => film.year && matches.filter((other) => other.year === film.year).length === 1);
  if (!alone) {
    return fail(
      `Several films match "${asked}" (${years}), and the year does not tell them apart. Add the one you want in Radarr.`,
    );
  }
  return fail(`Several films match "${asked}" (${years}). Add the year, for example "${title} ${alone.year}".`);
}

const movie = matches[0];
const name = label(movie);

// A lookup result that Radarr already has carries its own id.
if (movie.id) {
  if (movie.hasFile) return fail(`${name} is already in the library.`);
  if (movie.monitored) return fail(`${name} was already requested. Radarr is still looking for it.`);
  return fail(
    `${name} is in Radarr but not monitored, so nothing is searching for it. Turn monitoring on for it in Radarr.`,
  );
}

return [{ json: { ok: true, movie, name } }];
