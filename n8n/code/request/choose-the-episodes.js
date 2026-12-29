// Decides which episodes to fetch, from the season's episode list in Sonarr.
//
// After a show is added, Sonarr loads its episode list and then applies the
// "monitor nothing" option of the add, a moment later. Monitoring set before
// that moment would be overwritten. The show carries "addOptions" until Sonarr
// is done, so while it does, or while the list is empty, this step answers
// "wait" and the workflow asks again a few seconds later, up to a limit.
//
// What this step chooses can be out of date by the time the show's turn comes
// ("Lock the show"): Sonarr may have imported an episode meanwhile. "Check the
// episodes again" therefore chooses the episodes again from a fresh list, and
// the search; this step's result decides whether the request is made at all,
// and what it is called.
//
// The subtitle tags that "Prepare the show" chose are compared with the show's
// tags as Sonarr has them now, read in "Get the show". A show added a moment
// ago already has them; tag_changes is then null, and nothing is sent.
// Output: { state: 'wait' }, { state: 'fail', reply }, or
// { state: 'ok', app, name, note, lock_key, series_id, season, whole_season,
//   episode_ids, season_pass, tag_changes }. tag_changes is null when the
// show's tags stay as they are, or { remove, add }: the bodies that take this
// request's tags off the show and put them on.

const MAX_TRIES = 20;

const request = $('Check request').first().json.request;
const { show, name } = $('Pick the show').first().json;
const prepared = $('Prepare the show').first().json;
let label = prepared.label;
// When another request added the show a moment before this one, the show has
// the profile that request chose. The reply then names it, as it does for any
// show that was already in Sonarr.
if ($('Find the show').isExecuted) {
  const current = $('Get the show').last().json;
  if (prepared.body && current.qualityProfileId !== prepared.body.qualityProfileId) {
    const profile = $("Get Sonarr's quality profiles")
      .all()
      .map((item) => item.json)
      .find((candidate) => candidate.id === current.qualityProfileId);
    label = `${label.replace(/, up to 4K$/, '')}, with the show's existing profile "${profile ? profile.name : 'unknown'}"`;
  }
}
const seriesId = $('Show id').first().json.series_id;
const fail = (reply) => [{ json: { state: 'fail', reply } }];

const episodes = $input
  .all()
  .map((item) => item.json)
  .filter((episode) => episode && episode.id && episode.seasonNumber === request.season);

// Sonarr only lists a show's seasons and episodes in full once the show is
// added, so a new show is added before they can be checked. When the season or
// the episode then turns out not to exist, the show stays in Sonarr, with
// nothing monitored, and the reply says so. It is not removed: another request
// may have started to use it in the meantime, and removing it would discard
// what that request set up. "Find the show" runs only when this request's own
// add was refused, so then the show was added by another request.
const addedHere = $('Add the show').isExecuted && !$('Find the show').isExecuted;
const kept = addedHere ? ' The show was added to Sonarr with nothing monitored.' : '';
const missing = (reply) => fail(`${reply}${kept}`);

const current = $('Get the show').last().json;
const settingUp = Boolean(current.addOptions);
if (episodes.length === 0 && !settingUp) {
  // The lookup listed the season, but the show as Sonarr has set it up does
  // not have it: waiting would not bring it. A season that the show does list
  // can still be waiting for its episodes.
  const seasons = (current.seasons ?? []).map((season) => season.seasonNumber);
  if (seasons.length > 0 && !seasons.includes(request.season)) {
    return missing(`${name} has no season ${request.season}.`);
  }
}
if (episodes.length === 0 || settingUp) {
  if ($runIndex < MAX_TRIES - 1) return [{ json: { state: 'wait' } }];
  if (settingUp) return fail(`Sonarr is still setting up ${name}. Try again in a minute.`);
  return fail(`Sonarr has no episodes for ${name} season ${request.season} yet. Try again in a minute.`);
}

let wanted;
if (request.episode) {
  const episode = episodes.find((candidate) => candidate.episodeNumber === request.episode);
  if (!episode) return missing(`${name} season ${request.season} has no episode ${request.episode}.`);
  if (episode.hasFile) return fail(`${label} is already in the library.`);
  wanted = [episode];
} else {
  // Episodes that have not aired yet are included: they stay monitored, so
  // Sonarr fetches each one when it is released.
  wanted = episodes.filter((episode) => !episode.hasFile);
  if (wanted.length === 0) return fail(`${label} is already in the library.`);
}

// The reason to refuse the request for lack of free space, or an empty text.
// The show stays where Sonarr has it, which can be another root folder than the
// one from the settings, on another drive. So the root folder that holds its
// path counts. A limit of 0 turns the check off. Space that downloads still in
// progress will take is not counted.
const spaceProblem = (title) => {
  const settings = $('Settings').first().json;
  const limit = settings.min_free_gb_show;
  if (!(limit > 0)) return '';
  const clean = (path) => String(path ?? '').replace(/\/+$/, '');
  // One root folder can lie inside another: the longest match is the closest.
  const [folder] = $("Get Sonarr's root folders")
    .all()
    .map((item) => item.json)
    .filter(
      (candidate) => candidate && candidate.path && `${clean(current.path)}/`.startsWith(`${clean(candidate.path)}/`),
    )
    .sort((a, b) => clean(b.path).length - clean(a.path).length);
  if (!folder) {
    return `Sonarr has no root folder for ${name}, which is in "${current.path}". Add the folder that holds it in Sonarr.`;
  }
  if (!Number.isFinite(folder.freeSpace)) {
    return `Sonarr could not tell how much space is free in "${folder.path}". Check that the drive is mounted, then try again.`;
  }
  const free = folder.freeSpace / 1024 ** 3;
  if (free >= limit) return '';
  // Rounded down, so that the number shown is never as high as the limit.
  const shown = (Math.floor(free * 10) / 10).toFixed(1);
  return `Not enough free space for ${title}: ${shown} GB free, and a show needs at least ${limit} GB.`;
};

// Something is left to download, so the free space matters now. A show that
// this request added was checked before that, in "Prepare the show". Any other
// show is checked here, where its path is known: one the lookup found in
// Sonarr, and one that another request or client added in the meantime.
// Nothing has been changed for it yet.
if (!addedHere) {
  const two = (number) => String(number).padStart(2, '0');
  const what = request.episode ? `S${two(request.season)}E${two(request.episode)}` : `season ${request.season}`;
  const noSpace = spaceProblem(`${name} ${what}`);
  if (noSpace) return fail(noSpace);
}

// A request that does not say what it wants for subtitles inherits the show's
// setting. Whether that is "off" is read again here from the fresh tags:
// another request may have turned subtitles off since the show was looked up,
// and the reply has to say so. The rest of the note is kept as "Prepare the
// show" wrote it: the choice about the translation, or the setting a request
// asked for.
const tagsNow = Array.isArray(current.tags) ? current.tags : [];
let note = prepared.note ?? '';
if (request.subtitles !== true && request.subtitles !== false && Number.isInteger(prepared.off_tag)) {
  if (tagsNow.includes(prepared.off_tag)) note = ', without subtitles, as set for the show before';
  else if (request.translate === true) note = ', with AI translation';
  else note = request.translate === false ? ', without AI translation' : '';
}

// Only the tags this request adds or removes are sent, as "remove" and "add"
// operations that Sonarr applies to the show's tags as it has them at that
// moment. Sending the whole list instead would undo a change that another
// request for the same show, say for another season, made in between: the
// show lock does not cover this step.
const toRemove = (prepared.tags_remove ?? []).filter((tag) => tagsNow.includes(tag));
const toAdd = (prepared.tags_add ?? []).filter((tag) => !tagsNow.includes(tag));
const tagChanges =
  toRemove.length > 0 || toAdd.length > 0
    ? {
        remove: { seriesIds: [seriesId], tags: toRemove, applyTags: 'remove' },
        add: { seriesIds: [seriesId], tags: toAdd, applyTags: 'add' },
      }
    : null;

return [
  {
    json: {
      state: 'ok',
      app: 'Sonarr',
      name: label,
      note,
      lock_key: `couchcall:req:tv:${show.tvdbId}:s${request.season}:e${request.episode ?? 'all'}`,
      series_id: seriesId,
      season: request.season,
      whole_season: !request.episode,
      episode_ids: wanted.map((episode) => episode.id),
      // What "Monitor the show" sends: the show itself and, for a season
      // request, that season. Monitoring the season is what makes Sonarr fetch
      // episodes that are added to it later. Episodes are not changed by this
      // call, so the ones that already have a file stay as they are; the
      // wanted ones are monitored by the step after it.
      season_pass: {
        series: [
          {
            id: seriesId,
            monitored: true,
            ...(request.episode ? {} : { seasons: [{ seasonNumber: request.season, monitored: true }] }),
          },
        ],
      },
      tag_changes: tagChanges,
    },
  },
];
