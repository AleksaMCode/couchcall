// Chooses the show from Sonarr's lookup results, by the same rule as for
// films: exactly one show with the requested title (and year, when one was
// given) is used. Anything else ends with a reason.
// Output: { ok: true, show, name } or { ok: false, reply }.

const request = $('Check request').first().json.request;
const fail = (reply) => [{ json: { ok: false, reply } }];

// TVDB adds a year or a country to some titles to tell shows apart
// ("Doctor Who (2005)", "The Office (US)"). split() separates that ending
// from the title: the year is compared with the show's year, and the country
// is the edition. A request can carry its year the same way ("Doctor Who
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

// A request that names an edition ("The Office (US)") only matches that
// edition. This comes first; the year then narrows what is left. A request
// without an edition matches every show with that title, as before.
let wanted = split(request.title);
const sameTitle = (show) => split(show.title).base === wanted.base;
if (!wanted.edition && !candidates.some(sameTitle)) {
  // "The Office US": a country written without brackets is read as an
  // edition only when no show has it as part of its title.
  const bare = String(request.title).trim().match(/^(.*\S)\s+([A-Z]{2})$/);
  if (bare) wanted = { ...split(bare[1]), edition: bare[2] };
}
let matches = candidates.filter(sameTitle);
if (wanted.edition) matches = matches.filter((show) => split(show.title).edition === wanted.edition);
// The year given with the request, or else the one written in its title. A
// show matches by its own year or by the year in its title: TVDB's "Doctor Who
// (2023)" has 2024 as its year.
const year = request.year ?? wanted.year;
if (year) matches = matches.filter((show) => show.year === year || split(show.title).year === year);

if (matches.length === 0) {
  const closest = candidates.slice(0, 3).map(label).join(', ');
  return fail(`No exact match for "${asked}". Closest: ${closest}.`);
}
if (matches.length > 1) {
  const years = matches.map((show) => show.year).join(', ');
  // The example keeps the season or episode that was asked for, so that it
  // can be sent as it is: a TV request without a season is refused.
  const pad = (number) => String(number).padStart(2, '0');
  const part =
    request.episode != null ? `S${pad(request.season)}E${pad(request.episode)}` : `season ${request.season}`;
  return fail(
    `Several shows match "${asked}" (${years}). Add the year, for example "${request.title} ${matches[0].year} ${part}".`,
  );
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
