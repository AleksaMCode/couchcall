// Checks whether Bazarr is done searching, and what it found.
//
// Bazarr only says that it accepted a search, and runs it later in its job
// queue. So its queue is read every quarter of a minute until no search is
// left in it. Then, and not before, what is still missing was not found.
// Output: { state: 'wait' } to ask again, or { state: 'done', text }.

const found = $('Find the title').first().json;
const items = $('Leave out what is running')
  .all()
  .map((item) => item.json);
const done = (text) => [{ json: { state: 'done', text } }];

const searches = $('Search').all();
if (searches.every((item) => item.json.error !== undefined)) {
  return done(`I couldn't start the search for ${found.name}: Bazarr did not accept it.`);
}

// Four tries a minute: ten minutes, and one more for each subtitle.
const tries = 40 + 4 * searches.length;
const jobs = $('Ask what Bazarr is doing').first().json.data;
const titles = $('Ask Bazarr again').first().json.data;
// "Searching subtitles" while it waits, "Searching FR for ..." while it runs.
const busy =
  !Array.isArray(jobs) ||
  jobs.some((job) => ['pending', 'running'].includes(job.status) && /^Searching\b/.test(job.job_name ?? ''));
const last = $runIndex >= tries - 1;
if ((busy || !Array.isArray(titles)) && !last) return [{ json: { state: 'wait' } }];
if (!Array.isArray(titles)) return done(`I lost contact with Bazarr while it looked for subtitles for ${found.name}.`);

const same = (a, b) => a.code2 === b.code2 && a.forced === (b.forced === true) && a.hi === (b.hi === true);
const result = items.map((item) => {
  const title = titles.find((one) => (item.media === 'movie' ? one.radarrId : one.sonarrEpisodeId) === item.id);
  // A title that is gone from the list has nothing that could be called found.
  const open = (search) => !title || (title.missing_subtitles ?? []).some((language) => same(search, language));
  return {
    short: item.short,
    found: item.searches.filter((search) => !open(search)).map(({ label }) => label),
    missing: item.searches.filter(open).map(({ label }) => label),
  };
});

const join = (names) => new Intl.ListFormat('en').format(names);
const missing = result.filter((item) => item.missing.length > 0);
const why = busy
  ? 'Bazarr is still searching, so more may follow.'
  : 'There may be none yet, or the daily download limit was reached. Bazarr keeps looking.';

if (found.media === 'movie' || found.episode !== null) {
  const [only] = result;
  if (only.missing.length === 0) return done(`Subtitles added for ${found.name}: ${join(only.found)}.`);
  const start =
    only.found.length > 0
      ? `Subtitles added for ${found.name}: ${join(only.found)}. Not found: ${join(only.missing)}.`
      : `No subtitles found for ${found.name}: ${join(only.missing)}.`;
  return done(`${start} ${why}`);
}

const total = result.reduce((sum, item) => sum + item.found.length, 0);
const all = total + missing.reduce((sum, item) => sum + item.missing.length, 0);
if (missing.length === 0) return done(`Subtitles added for ${found.name}: all ${all} that were missing.`);
const shown = missing.slice(0, 30).map((item) => `• ${item.short}: ${join(item.missing)}`);
if (missing.length > shown.length) shown.push(`and ${missing.length - shown.length} more`);
return done(`Subtitles added for ${found.name}: ${total} of ${all}. Not found:\n${shown.join('\n')}\n${why}`);
