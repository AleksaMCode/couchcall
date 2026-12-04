// Chooses the episodes and the search again, from an episode list read after
// "Lock the show".
//
// "Choose the episodes" looked at the season before the request waited for
// its turn, and Sonarr may have imported an episode since. Monitoring that
// episode again could make Sonarr fetch another copy of it, so the episodes to
// monitor are the ones that have no file now.
//
// Sonarr can import an episode even after this step, and its SeasonSearch and
// EpisodeSearch also look for better copies of episodes that have a file. So
// a season request is searched with MissingEpisodeSearch for this show:
// Sonarr itself then leaves out every episode that has a file at the moment
// the search runs, and searches a season's missing episodes together, which
// still finds releases of the whole season. That search covers every
// monitored, missing, already aired episode of the show, so it also retries
// what earlier requests asked for and Sonarr has not found yet. Sonarr has
// no such search for one season alone.
//
// A request for one episode is searched by that episode's id.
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
  {
    json: {
      recheck: 'fail',
      reply: `Sonarr no longer lists ${what} of ${show} season ${chosen.season}. Ask again to retry.`,
    },
  },
];

if (!chosen.whole_season) {
  const episode = episodes.find((candidate) => candidate.episodeNumber === request.episode);
  if (!episode) return fail(`episode ${request.episode}`);
  if (episode.hasFile) return done;
  return [
    {
      json: { recheck: 'ok', episode_ids: [episode.id], command: { name: 'EpisodeSearch', episodeIds: [episode.id] } },
    },
  ];
}

if (episodes.length === 0) return fail('any episode');
// Episodes that have not aired yet are included: they stay monitored, so
// Sonarr fetches each one when it is released.
const wanted = episodes.filter((episode) => !episode.hasFile).map((episode) => episode.id);
if (wanted.length === 0) return done;

const command = { name: 'MissingEpisodeSearch', seriesId: chosen.series_id, monitored: true };

return [{ json: { recheck: 'ok', episode_ids: wanted, command } }];
