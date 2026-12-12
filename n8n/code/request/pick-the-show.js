// Chooses the show from Sonarr's lookup results, by the same rule as for
// films: exactly one show with the requested title (and year, when one was
// given) is used. Anything else ends with a reason.
// Output: { ok: true, show, name } or { ok: false, reply }.

const request = $('Check request').first().json.request;
const fail = (reply) => [{ json: { ok: false, reply } }];

// TVDB adds a year or a country to some titles to tell shows apart
// ("Captain Orbit (2005)", "The Night Ledger (US)"). split() separates that ending
// from the title: the year is compared with the show's year, and the country
// is the edition. A request can carry its year the same way ("Captain Orbit
// (2005)" with no year given separately), so that year is kept and used.
const TAG = /\s*\((\d{4}|[A-Z]{2})\)\s*$/;
// Lower case, no accents, no punctuation.
const normalise = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const split = (value) => {
  let title = String(value ?? '').trim();
  let edition = null;
  let year = null;
  // At most a country and a year, in either order.
  for (let i = 0; i < 2; i += 1) {
    const tag = title.match(TAG);
    if (!tag) break;
    if (/^[A-Z]{2}$/.test(tag[1])) edition = edition ?? tag[1];
    else year = year ?? Number(tag[1]);
    title = title.replace(TAG, '');
  }
  return { base: normalise(title), edition, year };
};
const label = (show) => (show.year && !/\(\d{4}\)\s*$/.test(show.title) ? `${show.title} (${show.year})` : show.title);

const seen = new Set();
const candidates = $input
  .all()
  .map((item) => item.json)
  .filter((show) => show && show.tvdbId && !seen.has(show.tvdbId) && seen.add(show.tvdbId));

const asked = request.year ? `${request.title} (${request.year})` : request.title;
if (candidates.length === 0) return fail(`Nothing found for "${asked}".`);

// A request that names an edition ("The Night Ledger (US)") only matches that
// edition. This comes first; the year then narrows what is left. A request
// without an edition matches every show with that title, as before.
let wanted = split(request.title);
const sameTitle = (show) => split(show.title).base === wanted.base;
if (!wanted.edition && !candidates.some(sameTitle)) {
  // "The Night Ledger US": a country written without brackets is read as an
  // edition only when no show has it as part of its title.
  const bare = String(request.title)
    .trim()
    .match(/^(.*\S)\s+([A-Z]{2})$/);
  if (bare) wanted = { ...split(bare[1]), edition: bare[2] };
}
let matches = candidates.filter(sameTitle);
if (wanted.edition) matches = matches.filter((show) => split(show.title).edition === wanted.edition);
// A show has two years: its own, and sometimes one in its title, and they can
// differ: TVDB can list "Captain Orbit (2023)" with 2024 as its year. Shows that match
// the first way are used; only when there are none, the ones that match the
// other way. A year given with the request is compared with the show's own
// year first, so that the show of that year is not made ambiguous by another
// one that merely has the year in its title. A year written in the request's
// title is compared with the titles first, because that is where it was
// written.
const ownYear = (wantedYear) => (show) => show.year === wantedYear;
const titleYear = (wantedYear) => (show) => split(show.title).year === wantedYear;
const ofYear = (shows, wantedYear, fromTitle) => {
  const [first, second] = fromTitle ? [titleYear, ownYear] : [ownYear, titleYear];
  const preferred = shows.filter(first(wantedYear));
  return preferred.length > 0 ? preferred : shows.filter(second(wantedYear));
};
// The year given with the request, or else the one written in its title.
const year = request.year ?? wanted.year;
if (year) matches = ofYear(matches, year, !request.year);

if (matches.length === 0) {
  const closest = candidates.slice(0, 3).map(label).join(', ');
  return fail(`No exact match for "${asked}". Closest: ${closest}.`);
}
if (matches.length > 1) {
  const years = matches.map((show) => show.year).join(', ');
  // The example keeps the season or episode that was asked for, so that it
  // can be sent as it is: a TV request without a season is refused.
  const pad = (number) => String(number).padStart(2, '0');
  const part = request.episode != null ? `S${pad(request.season)}E${pad(request.episode)}` : `season ${request.season}`;
  // Only an addition that leaves exactly one of these shows is suggested: a
  // year, or else a country, or else both. What the request already says
  // cannot be changed by adding to it.
  // A suggested year is sent as a year of its own, so it is compared the way
  // such a year is.
  const narrowed = (edition, byYear) => {
    const ofEdition = matches.filter((show) => !edition || split(show.title).edition === edition);
    return byYear ? ofYear(ofEdition, byYear, false) : ofEdition;
  };
  const options = [];
  for (const show of matches) {
    const edition = wanted.edition ? null : split(show.title).edition;
    const own = year ? [] : [show.year, split(show.title).year].filter(Boolean);
    for (const byYear of own) options.push({ rank: 0, edition: null, byYear });
    if (edition) options.push({ rank: 1, edition, byYear: null });
    if (edition) for (const byYear of own) options.push({ rank: 2, edition, byYear });
  }
  const option = options
    .sort((first, second) => first.rank - second.rank)
    .find((candidate) => narrowed(candidate.edition, candidate.byYear).length === 1);
  if (!option) {
    return fail(
      `Several shows match "${asked}" (${years}), and neither the year nor the country tells them apart. Add the one you want in Sonarr.`,
    );
  }
  // A year that was given apart from the title is not in request.title, so it
  // is repeated here: without it the example would match more shows again.
  const exampleYear = option.byYear ?? request.year;
  const example = [
    option.edition ? `${request.title} (${option.edition})` : request.title,
    ...(exampleYear ? [exampleYear] : []),
    part,
  ].join(' ');
  const advice = option.edition ? 'Say which one' : 'Add the year';
  return fail(`Several shows match "${asked}" (${years}). ${advice}, for example "${example}".`);
}

const show = matches[0];
const name = label(show);

// The lookup lists the show's seasons, so a season that does not exist is
// refused before anything is added to Sonarr.
const seasons = (show.seasons ?? []).map((season) => season.seasonNumber);
if (seasons.length > 0 && !seasons.includes(request.season)) {
  return fail(`${name} has no season ${request.season}.`);
}

return [{ json: { ok: true, show, name } }];
