// Chooses the episodes and the search again, from an episode list read after
// "Lock the show".
//
// "Choose the episodes" made the same choice before the request waited for
// its turn, and Sonarr may have imported an episode since. Monitoring that
// episode again, or sending a season search that was chosen while the season
// had no files, could make Sonarr fetch another copy of it. So what is sent to
// Sonarr comes from this step: the episodes that have no file now, and a
// season search only if the season still has no file at all.
//
// Whether the request is valid, and what it is called, was settled by "Choose
// the episodes" and is not decided again here.
// Output: { recheck: 'ok', episode_ids, command }, { recheck: 'done', reply }
// when every wanted episode has a file by now, or { recheck: 'fail', reply }
// when Sonarr no longer lists what was chosen. The reply is what the user is
// told; nothing is changed in Sonarr in either of those two cases.

const chosen = $('Choose the episodes').last().json;
const request = $('Check request').first().json.request;
const show = $('Pick the show').first().json.name;

const episodes = $input
  .all()
  .map((item) => item.json)
  .filter((episode) => episode && episode.id && episode.seasonNumber === chosen.season);

const done = [{ json: { recheck: 'done', reply: `${chosen.name} is already in the library.` } }];
const fail = (what) => [
  { json: { recheck: 'fail', reply: `Sonarr no longer lists ${what} of ${show} season ${chosen.season}. Ask again to retry.` } },
];

if (!chosen.whole_season) {
  const episode = episodes.find((candidate) => candidate.episodeNumber === request.episode);
  if (!episode) return fail(`episode ${request.episode}`);
  if (episode.hasFile) return done;
  return [{ json: { recheck: 'ok', episode_ids: [episode.id], command: { name: 'EpisodeSearch', episodeIds: [episode.id] } } }];
}

if (episodes.length === 0) return fail('any episode');
// Episodes that have not aired yet are included: they stay monitored, so
// Sonarr fetches each one when it is released.
const wanted = episodes.filter((episode) => !episode.hasFile).map((episode) => episode.id);
if (wanted.length === 0) return done;

// A season search also looks for better copies of episodes that have a file.
// With nothing downloaded it is the better search, because it finds releases
// of the whole season; otherwise only the missing episodes are searched for.
const command =
  wanted.length === episodes.length
    ? { name: 'SeasonSearch', seriesId: chosen.series_id, seasonNumber: chosen.season }
    : { name: 'EpisodeSearch', episodeIds: wanted };

return [{ json: { recheck: 'ok', episode_ids: wanted, command } }];
